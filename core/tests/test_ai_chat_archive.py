"""Verify complete, consistent ZIP exports with bounded attachment reads."""

# This file is part of Nurse Scheduling Project, see <https://github.com/j3soon/nurse-scheduling>.
#
# Copyright (C) 2023-2026 Johnson Sun
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU Affero General Public License as
# published by the Free Software Foundation, either version 3 of the
# License, or (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU Affero General Public License for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# This test is mostly AI generated.

import asyncio
import base64
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4
from zipfile import ZipFile

import psycopg
import pytest
from psycopg.conninfo import make_conninfo
from starlette.requests import ClientDisconnect

from nurse_scheduling.ai import chat_archive
from nurse_scheduling.ai.chat_archive import (
    FILE_CHUNK_BYTES,
    ChatArchiveResponse,
    ChatSessionNotFoundError,
    PreparedChatArchives,
    create_chat_archive,
)
from nurse_scheduling.ai.chat_export import build_saved_chat_export
from nurse_scheduling.ai.history import ChatHistory, _owner_hash
from nurse_scheduling.ai.sessions import SessionStore
from nurse_scheduling.ai.workspace import SandboxAttachment
from nurse_scheduling.server.auth import AuthCredential, create_stream_token

from . import test_ai_basic as basic
from .test_ai_history import postgres_history, uninitialized_postgres_history

__all__ = ["postgres_history", "uninitialized_postgres_history"]


def seed_files(history):
    store = SessionStore(basic.make_settings())
    session = store.create(str(uuid4()), basic.schedule_spec_yaml())
    payload = b"all original bytes\x00" * (FILE_CHUNK_BYTES // 5)
    uploads = store.retain_uploads(
        session.id, session.owner_token, [SandboxAttachment("../../原始 [data].txt", "text/plain", payload)]
    )
    history.save_session(session.id, store.recovery_state(session.id), uploads=uploads)
    store.remove_upload(session.id, session.owner_token, uploads[0].id)
    history.save_session(session.id, store.recovery_state(session.id))
    files = [
        {
            "kind": "download",
            "source_id": "generated",
            "run_id": "run",
            "filename": "download.zip",
            "media_type": "application/zip",
            "data": b"generated ZIP",
        },
        {
            "kind": "optimizer-workbook",
            "source_id": "job",
            "filename": "optimized-schedule.xlsx",
            "media_type": "application/xlsx",
            "data": b"workbook",
        },
    ]
    # The generated download is detached too. Every version still belongs in the archive.
    history.save_session(session.id, store.recovery_state(session.id), files=files)
    return session, payload


def test_zip_contains_documents_state_and_every_archived_file(postgres_history):
    session, payload = seed_files(postgres_history)
    curve = [{"elapsedSeconds": 1, "currentBestScore": 5}, {"elapsedSeconds": 3, "currentBestScore": 8}]
    completion = {"job_id": "job", "state": "completed", "terminal": True, "downloadable": True, "score_curve": curve}
    postgres_history.append_events(session.id, [(1, 1, None, "optimization", completion)])
    with create_chat_archive(postgres_history, session.id, owner=session.owner_token) as output:
        assert not isinstance(output, io.BytesIO)
        with ZipFile(output) as archive:
            assert {"chat.html", "chat.md", "chat.json", "schedule-spec.yaml", "manifest.json"} <= set(
                archive.namelist()
            )
            manifest = json.loads(archive.read("manifest.json"))
            assert {file["kind"] for file in manifest["files"]} == {"upload", "download", "optimizer-workbook"}
            assert archive.read("schedule-spec.yaml").decode() == session.schedule_spec_yaml
            snapshot = json.loads(archive.read("chat.json"))
            assert snapshot["session_state"]["uploads"] == []
            assert snapshot["session_id"] == session.id
            assert snapshot["snapshot_at"] == manifest["snapshot_at"]
            assert snapshot["events"][0]["data"]["score_curve"] == curve
            html, markdown = archive.read("chat.html").decode(), archive.read("chat.md").decode()
            assert 'aria-label="Optimization score trend"' in html
            for file in manifest["files"]:
                data = archive.read(file["path"])
                assert len(data) == file["bytes"]
                assert hashlib.sha256(data).hexdigest() == file["sha256"]
                assert file["path"].startswith("attachments/")
                assert ".." not in Path(file["path"]).parts
                if file["kind"] == "upload":
                    assert data == payload and file["removed_at"] is not None
                    assert "原始" in file["path"]
                if file["kind"] == "download":
                    assert file["removed_at"] is not None
            assert "Session files" in html and "## Session files" in markdown
            assert "%E5%8E%9F%E5%A7%8B" in html and "%E5%8E%9F%E5%A7%8B" in markdown


def test_zip_reads_one_repeatable_snapshot_in_bounded_chunks(postgres_history, monkeypatch):
    session, payload = seed_files(postgres_history)
    original = chat_archive.read_file_chunk
    chunks = []
    changed = False

    def read(connection, session_id, file_id, offset, length):
        nonlocal changed
        data = original(connection, session_id, file_id, offset, length)
        chunks.append(len(data))
        if not changed:
            changed = True
            with postgres_history._connect() as writer:
                writer.execute("UPDATE chat_files SET data = %s WHERE id = %s", (b"replacement", file_id))
                writer.execute(
                    "UPDATE chat_sessions SET state = jsonb_set(state, '{schedule_spec_yaml}', '\"description: changed\"') WHERE id = %s",
                    (session_id,),
                )
        return data

    monkeypatch.setattr(chat_archive, "read_file_chunk", read)
    with create_chat_archive(postgres_history, session.id) as output, ZipFile(output) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        uploaded = next(file for file in manifest["files"] if file["kind"] == "upload")
        assert archive.read(uploaded["path"]) == payload
        assert archive.read("schedule-spec.yaml").decode() == session.schedule_spec_yaml
    assert len(chunks) > len(manifest["files"])
    assert max(chunks) <= FILE_CHUNK_BYTES


def test_zip_checks_owner_and_expiry_and_closes_failed_output(postgres_history, monkeypatch):
    session, _payload = seed_files(postgres_history)
    outputs = []
    temporary_file = tempfile.TemporaryFile

    def temporary(*args, **kwargs):
        output = temporary_file(*args, **kwargs)
        outputs.append(output)
        return output

    monkeypatch.setattr(chat_archive.tempfile, "TemporaryFile", temporary)
    with pytest.raises(ChatSessionNotFoundError):
        create_chat_archive(postgres_history, session.id, owner=str(uuid4()))
    assert outputs[-1].closed
    with postgres_history._connect() as connection:
        connection.execute("UPDATE chat_sessions SET expires_at = now() - interval '1 second'")
    with pytest.raises(ChatSessionNotFoundError):
        create_chat_archive(postgres_history, session.id)
    assert outputs[-1].closed


def test_zip_rendering_errors_are_not_reported_as_missing_sessions(postgres_history, monkeypatch):
    def broken(_snapshot, _format):
        raise KeyError("run_id")

    monkeypatch.setattr(chat_archive, "build_saved_chat_export", broken)
    app = basic.create_test_app(
        settings=basic.make_settings(history_postgres_url="test"), provider=basic.FakeProvider()
    )
    with basic.AuthenticatedTestClient(app, raise_server_exceptions=False) as client:
        session = basic.create_session(client)
        # A rendering bug is a server error that monitoring reports, not a missing chat.
        assert client.get(f"/v1/sessions/{session}/export").status_code == 500


@pytest.mark.parametrize("disconnect", [False, True], ids=["complete", "disconnect"])
def test_zip_response_closes_disk_file(disconnect):
    output = tempfile.TemporaryFile()  # noqa: SIM115 - response cleanup is the behavior under test.
    output.write(b"archive")
    response = ChatArchiveResponse(output, "chat.zip")
    sent = []

    async def receive():
        return {"type": "http.disconnect"}

    async def send(message):
        if disconnect:
            raise OSError("client disconnected")
        sent.append(message)

    async def run():
        await response({"type": "http", "asgi": {"spec_version": "2.4"}}, receive, send)

    if disconnect:
        with pytest.raises(ClientDisconnect):
            asyncio.run(run())
    else:
        asyncio.run(run())
        assert b"".join(item.get("body", b"") for item in sent) == b"archive"
    assert output.closed


def test_zip_cli_matches_the_shared_writer_and_preserves_output_on_error(postgres_history, tmp_path):
    session, _payload = seed_files(postgres_history)
    with postgres_history._connect() as connection:
        database_url = connection.info.dsn
        if connection.info.password:
            database_url = make_conninfo(database_url, password=connection.info.password)
    destination = tmp_path / "chat.zip"
    environment = {**os.environ, "AI_HISTORY_POSTGRES_URL": database_url}
    result = subprocess.run(
        [sys.executable, "-m", "nurse_scheduling.ai.export_chat", session.id, str(destination)],
        env=environment,
        capture_output=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode()
    with create_chat_archive(postgres_history, session.id) as expected:
        assert destination.read_bytes() == expected.read()
    before = destination.read_bytes()
    result = subprocess.run(
        [sys.executable, "-m", "nurse_scheduling.ai.export_chat", str(uuid4()), str(destination)],
        env=environment,
        capture_output=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 1
    assert b"Could not export the saved chat: Chat session not found." in result.stderr
    assert destination.read_bytes() == before
    assert not list(tmp_path.glob(".chat-export-*"))


def test_native_download_link_is_scoped_to_the_session_and_expires(postgres_history):
    app = basic.create_test_app(
        settings=basic.make_settings(history_postgres_url="test"), provider=basic.FakeProvider()
    )
    with basic.AuthenticatedTestClient(app) as client:
        session = basic.create_session(client)
        owner = client.cookies[basic.OWNER_COOKIE]
        prepared = client.post(f"/v1/sessions/{session}/export")
        assert prepared.status_code == 200 and prepared.headers["cache-control"] == "no-store"
        token = prepared.json()["download_token"]
        assert token and basic.AI_AUTH_TOKEN not in token and owner not in token
        url = f"/v1/sessions/{session}/export?download={prepared.json()['download_id']}&token={token}"
        downloaded = client.get(url, headers={"Authorization": ""})
        assert downloaded.status_code == 200
        assert downloaded.headers["content-type"] == "application/zip"
        assert downloaded.headers["content-disposition"] == f'attachment; filename="ai-assistant-{session}.zip"'
        assert downloaded.headers["cache-control"] == "no-store"
        with create_chat_archive(postgres_history, session, owner=owner) as expected:
            assert downloaded.content == expected.read()
        other_session = basic.create_session(client)
        assert (
            client.get(f"/v1/sessions/{other_session}/export?token={token}", headers={"Authorization": ""}).status_code
            == 401
        )
        other = basic.AuthenticatedTestClient(app)
        # A browser that does not send the owner cookie can still redeem the link.
        other_downloaded = other.get(url, headers={"Authorization": ""})
        assert other_downloaded.status_code == 200 and other_downloaded.content == downloaded.content
        # Minting still requires the browser ownership cookie.
        assert other.post(f"/v1/sessions/{session}/export").status_code == 404
        other.close()
        expired = create_stream_token(
            basic.AI_AUTH_TOKEN,
            f"ai-chat-export:{session}:{_owner_hash(owner)}",
            ttl_seconds=300,
            now=datetime.now(UTC) - timedelta(seconds=600),
        )
        for bad in (expired, "invalid"):
            rejected = client.get(f"/v1/sessions/{session}/export?token={bad}", headers={"Authorization": ""})
            assert rejected.status_code == 401
            assert rejected.json()["detail"] == "The export download link is invalid or has expired."
        assert client.get(f"/v1/sessions/{session}/export", headers={"Authorization": ""}).status_code == 401
        assert client.post(url, headers={"Authorization": ""}).status_code == 401
        assert (
            client.post(
                f"/v1/sessions/{session}/messages?token={token}",
                headers={"Authorization": ""},
                json={"message": "This token must not authorize chat messages."},
            ).status_code
            == 401
        )
        stream_token = create_stream_token(basic.AI_AUTH_TOKEN, session, ttl_seconds=300)
        assert (
            client.get(f"/v1/sessions/{session}/export?token={stream_token}", headers={"Authorization": ""}).status_code
            == 401
        )


@pytest.mark.parametrize("cookies", [{}, {"nurse_scheduling_ai_owner": str(uuid4())}])
def test_native_download_link_works_for_a_session_that_is_not_loaded(postgres_history, cookies):
    settings = basic.make_settings(history_postgres_url="test")
    with basic.AuthenticatedTestClient(
        basic.create_test_app(settings=settings, provider=basic.FakeProvider())
    ) as client:
        session = basic.create_session(client)
        prepared = client.post(f"/v1/sessions/{session}/export").json()
        token = prepared["download_token"]
    # A restarted service has not loaded the session, and this browser sends no owner
    # cookie or another browser's owner cookie.
    restarted = basic.create_test_app(settings=settings, provider=basic.FakeProvider())
    with basic.AuthenticatedTestClient(restarted, cookies=cookies) as client:
        downloaded = client.get(
            f"/v1/sessions/{session}/export?download={prepared['download_id']}&token={token}",
            headers={"Authorization": ""},
        )
    assert downloaded.status_code == 200
    with ZipFile(io.BytesIO(downloaded.content)) as archive:
        assert json.loads(archive.read("manifest.json"))["session_id"] == session


def test_upload_events_link_their_own_version_of_a_reused_filename(postgres_history):
    app = basic.create_test_app(
        settings=basic.make_settings(history_postgres_url="test"), provider=basic.FakeProvider()
    )
    with basic.AuthenticatedTestClient(app) as client:
        session = basic.create_session(client)
        (first,) = basic.upload_files(client, session, ("roster.csv", b"draft", "text/csv"))
        assert client.delete(f"/v1/sessions/{session}/uploads/{first}").status_code == 204
        (second,) = basic.upload_files(client, session, ("roster.csv", b"corrected", "text/csv"))
        assert client.post(f"/v1/sessions/{session}/messages", json={"message": "Hello"}).status_code == 200
        exported = client.get(f"/v1/sessions/{session}/export")
    with ZipFile(io.BytesIO(exported.content)) as archive:
        html = archive.read("chat.html").decode()
        paths = {file["source_id"]: file["path"] for file in json.loads(archive.read("manifest.json"))["files"]}
    uploaded = [block.split('href="', 1)[1].split('"', 1)[0] for block in html.split('<ul class="attachments"')[1:]]
    assert uploaded == [paths[first], paths[second]]


def test_native_export_without_shared_auth_still_requires_owner(postgres_history):
    app = basic.create_test_app(
        settings=basic.make_settings(history_postgres_url="test", auth_token=None), provider=basic.FakeProvider()
    )
    with basic.AuthenticatedTestClient(app) as client:
        session = basic.create_session(client)
        assert client.post(f"/v1/sessions/{session}/export").json()["download_token"] is None
        assert client.get(f"/v1/sessions/{session}/export").status_code == 200


def test_browser_archive_fixture_uses_the_current_python_documents():
    reference = json.loads((Path(__file__).parent / "ai_fixtures/chat-export-archive.json").read_text(encoding="utf-8"))
    with ZipFile(io.BytesIO(base64.b64decode(reference["zip_base64"]))) as archive:
        snapshot = json.loads(archive.read("chat.json"))
        manifest = json.loads(archive.read("manifest.json"))
        html, markdown = chat_archive._documents(snapshot, manifest["files"])
        assert archive.read("chat.html").decode() == html == reference["html"]
        assert archive.read("chat.md").decode() == markdown
        for file in manifest["files"]:
            assert hashlib.sha256(archive.read(file["path"])).hexdigest() == file["sha256"]


def test_archive_documents_link_uploaded_files_without_touching_the_snapshot():
    reference = json.loads((Path(__file__).parent / "ai_fixtures/chat-export-archive.json").read_text(encoding="utf-8"))
    with ZipFile(io.BytesIO(base64.b64decode(reference["zip_base64"]))) as archive:
        snapshot = json.loads(archive.read("chat.json"))
        manifest = json.loads(archive.read("manifest.json"))
        html, markdown = chat_archive._documents(snapshot, manifest["files"])
    uploads = [file for file in manifest["files"] if file["kind"] == "upload"]
    assert uploads, "the golden archive should bundle uploaded files"
    for file in uploads:
        url = file["path"]
        # Each uploaded-file entry links to its copy inside the ZIP in a new tab.
        assert f'<a href="{url}" target="_blank" rel="noopener noreferrer">{file["filename"]} (' in html
        assert f"]({url})" in markdown
    # Attachment previews open in a new tab. Direct downloads keep the chat open.
    assert (
        html.count("<a ") - html.count('<a download="schedule-spec.yaml"') - html.count('<a class="optimizer-download"')
        == html.count('target="_blank" rel="noopener noreferrer"')
        > len(uploads)
    )
    # chat.json keeps the untouched snapshot, and snapshot-only exports stay plain.
    assert "file_urls" not in snapshot.get("metadata", {})
    solo_html = build_saved_chat_export(snapshot, "html")
    solo_markdown = build_saved_chat_export(snapshot, "markdown")
    assert '<a href="attachments/upload/' not in solo_html
    assert "](attachments/upload/" not in solo_markdown


def test_archive_links_each_optimizer_result_to_its_workbook():
    reference = json.loads((Path(__file__).parent / "ai_fixtures/chat-export-archive.json").read_text(encoding="utf-8"))
    with ZipFile(io.BytesIO(base64.b64decode(reference["zip_base64"]))) as archive:
        snapshot = json.loads(archive.read("chat.json"))
        files = json.loads(archive.read("manifest.json"))["files"]
    snapshot["events"] = [
        {
            "type": "optimization",
            "occurred_at": snapshot["snapshot_at"],
            "data": {
                "job_id": job_id,
                "state": "completed",
                "terminal": True,
                "downloadable": True,
                "result": {"score": score},
            },
        }
        for score, job_id in enumerate(("opt-1", "opt-2", "missing"), 1)
    ]
    workbook = next(file for file in files if file["kind"] == "optimizer-workbook")
    second_path = "attachments/optimizer-workbook/second/ward result.xlsx"
    files.append({**workbook, "source_id": "opt-2", "path": second_path})
    html, _markdown = chat_archive._documents(snapshot, files[::-1])
    first, second, missing = [
        article.split("</article>", 1)[0] for article in html.split('<article class="message optimizer">')[1:]
    ]
    assert f'class="optimizer-download" href="{workbook["path"]}" download' in first
    assert f'class="optimizer-download" href="{second_path.replace(" ", "%20")}" download' in second
    assert "Download schedule" not in missing
    assert "optimizer_workbook_urls" not in snapshot["metadata"]


def test_preparation_builds_the_archive_once_and_reports_build_errors(postgres_history, monkeypatch):
    app = basic.create_test_app(
        settings=basic.make_settings(history_postgres_url="test"), provider=basic.FakeProvider()
    )
    with basic.AuthenticatedTestClient(app) as client:
        session = basic.create_session(client)
        prepared = client.post(f"/v1/sessions/{session}/export")
        assert prepared.status_code == 200
        link = prepared.json()

        def fail_build(*_args, **_kwargs):
            raise OSError("disk unavailable")

        monkeypatch.setattr("nurse_scheduling.ai.app.create_chat_archive", fail_build)
        downloaded = client.get(
            f"/v1/sessions/{session}/export?download={link['download_id']}&token={link['download_token']}",
            headers={"Authorization": ""},
        )
        assert downloaded.status_code == 200
        with ZipFile(io.BytesIO(downloaded.content)) as archive:
            assert json.loads(archive.read("manifest.json"))["session_id"] == session
        failed = client.post(f"/v1/sessions/{session}/export")
        assert failed.status_code == 503
        assert failed.json()["detail"] == "The chat archive could not be created. Try again."


def test_prepared_archives_bound_disk_files_and_close_on_expiry_failure_and_shutdown(monkeypatch):
    now = 100.0
    monkeypatch.setattr(chat_archive, "monotonic", lambda: now)
    prepared = PreparedChatArchives(limit=1, ttl_seconds=300)
    with prepared.reserve("chat") as (identity, entry):
        first = entry.archive = io.BytesIO()
    with pytest.raises(OSError, match="Too many pending"), prepared.reserve("another"):
        pass
    assert prepared.take("another", identity) is None
    assert not first.closed
    now += 301
    prepared.prune()
    assert first.closed and not prepared.pending
    with pytest.raises(ValueError, match="failed"), prepared.reserve("chat") as (_, entry):
        failed = entry.archive = io.BytesIO()
        raise ValueError("failed")
    assert failed.closed and not prepared.pending
    with prepared.reserve("chat") as (identity, entry):
        delivered = entry.archive = io.BytesIO()
    assert prepared.take("chat", identity) is delivered
    prepared.close()
    assert not delivered.closed
    delivered.close()
    with prepared.reserve("chat") as (_, entry):
        abandoned = entry.archive = io.BytesIO()
    prepared.close()
    assert abandoned.closed


def test_export_link_cannot_be_forged_across_owners_or_credentials(monkeypatch):
    alice_token = "alice-bearer-token-1234"
    bob_token = "bob-bearer-token-5678"
    saved_auth: dict[str, tuple[str, str | None]] = {}

    class StubHistory:
        def __init__(self, _url: str) -> None:
            pass

        def initialize(self) -> None:
            pass

        def prune(self) -> None:
            pass

        async def maintain(self) -> None:
            await asyncio.Event().wait()

        async def write(self, operation: str, *args, **kwargs):
            if operation == "save_session":
                session_id, state = args[0], kwargs["state"]
                previous_cred = saved_auth.get(session_id, (None, None))[1]
                credential_id = kwargs.get("credential_id") or previous_cred
                saved_auth[session_id] = (_owner_hash(state[0]), credential_id)
            return True

        async def read(self, operation: str, *args, **kwargs):
            if operation == "session_export_authorization":
                return saved_auth.get(args[0])
            return None

    def fake_archive(_history, _session_id: str, *, owner: str | None = None):
        return io.BytesIO(b"PK\x05\x06" + b"\x00" * 18)

    monkeypatch.setattr("nurse_scheduling.ai.app.ChatHistory", StubHistory)
    monkeypatch.setattr("nurse_scheduling.ai.app.create_chat_archive", fake_archive)

    settings = basic.make_settings(
        history_postgres_url="postgresql://stub/test",
        auth_token=None,
        auth_tokens=(AuthCredential("alice", alice_token), AuthCredential("bob", bob_token)),
    )
    app = basic.create_test_app(settings=settings, provider=basic.FakeProvider())
    with basic.AuthenticatedTestClient(app, headers={"Authorization": f"Bearer {alice_token}"}) as alice:
        session = basic.create_session(alice)
        owner = alice.cookies[basic.OWNER_COOKIE]
        prepared = alice.post(f"/v1/sessions/{session}/export")
        assert prepared.status_code == 200
        valid_token = prepared.json()["download_token"]
        download_id = prepared.json()["download_id"]

        # Another browser sharing Alice's bearer key cannot forge a link without Alice's owner hash.
        forged_same_key = create_stream_token(alice_token, f"ai-chat-export:{session}", ttl_seconds=300)
        assert (
            alice.get(
                f"/v1/sessions/{session}/export?token={forged_same_key}", headers={"Authorization": ""}
            ).status_code
            == 401
        )
        # Another credential cannot forge a link even if it knew the owner hash.
        forged_other_key = create_stream_token(bob_token, f"ai-chat-export:{session}", ttl_seconds=300)
        forged_other_key_with_owner = create_stream_token(
            bob_token, f"ai-chat-export:{session}:{_owner_hash(owner)}", ttl_seconds=300
        )
        for forged in (forged_other_key, forged_other_key_with_owner):
            assert (
                alice.get(f"/v1/sessions/{session}/export?token={forged}", headers={"Authorization": ""}).status_code
                == 401
            )

        # Legitimate minted link still works without cookies (loaded and after eviction/restart).
        other_browser = basic.AuthenticatedTestClient(app, headers={"Authorization": f"Bearer {bob_token}"})
        assert (
            other_browser.get(
                f"/v1/sessions/{session}/export?download={download_id}&token={valid_token}",
                headers={"Authorization": ""},
            ).status_code
            == 200
        )
        other_browser.close()

    # After restart (session not in memory), server-side lookup authorizes the valid link and rejects forgeries.
    restarted = basic.create_test_app(settings=settings, provider=basic.FakeProvider())
    with basic.AuthenticatedTestClient(restarted, headers={"Authorization": f"Bearer {bob_token}"}) as bob:
        assert (
            bob.get(f"/v1/sessions/{session}/export?token={valid_token}", headers={"Authorization": ""}).status_code
            == 200
        )
        assert (
            bob.get(
                f"/v1/sessions/{session}/export?token={forged_other_key_with_owner}", headers={"Authorization": ""}
            ).status_code
            == 401
        )
    # Invalid session IDs fail as missing sessions before querying PostgreSQL.
    with pytest.raises(ChatSessionNotFoundError):
        chat_archive.write_chat_archive(StubHistory("postgresql://stub/test"), "not-a-uuid", io.BytesIO())


def test_export_link_lookup_reports_a_database_outage_as_unavailable(monkeypatch):
    class UnavailableHistory:
        read = ChatHistory.read

        def __init__(self, _url: str) -> None:
            pass

        def initialize(self) -> None:
            pass

        def prune(self) -> None:
            pass

        async def maintain(self) -> None:
            await asyncio.Event().wait()

        async def write(self, *_args, **_kwargs) -> bool:
            return True

        def session_export_authorization(self, _session_id: str):
            raise psycopg.OperationalError("database unavailable")

    monkeypatch.setattr("nurse_scheduling.ai.app.ChatHistory", UnavailableHistory)
    settings = basic.make_settings(history_postgres_url="postgresql://stub/test")
    app = basic.create_test_app(settings=settings, provider=basic.FakeProvider())
    with basic.AuthenticatedTestClient(app, raise_server_exceptions=False) as client:
        response = client.get(f"/v1/sessions/{uuid4()}/export?token=link", headers={"Authorization": ""})

    assert response.status_code == 503
    assert response.json() == {"detail": "The chat archive could not be created. Try again."}
