"""Build a complete session ZIP using bounded file reads and disk storage."""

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

# This file is mostly AI generated.

import hashlib
import json
import re
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import PurePosixPath
from time import monotonic
from typing import IO, BinaryIO, cast
from urllib.parse import quote
from uuid import UUID, uuid4
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

from starlette.responses import StreamingResponse

from .chat_export import _file_html, _file_markdown, build_saved_chat_export
from .history import ChatHistory, _owner_hash
from .workspace import SandboxAttachment, attachment_path

FILE_CHUNK_BYTES = 1024 * 1024


@dataclass
class PreparedChatArchive:
    """A reserved preparation slot and its completed disk file."""

    session_id: str
    archive: BinaryIO | None = None
    expires_at: float = 0


class PreparedChatArchives:
    """Bound pending disk files until download, expiry, or service shutdown."""

    def __init__(self, *, limit: int = 16, ttl_seconds: int = 300) -> None:
        self.limit = limit
        self.ttl_seconds = ttl_seconds
        self.pending: dict[str, PreparedChatArchive] = {}

    @contextmanager
    def reserve(self, session_id: str):
        self.prune()
        if len(self.pending) >= self.limit:
            raise OSError("Too many pending chat exports. Try again shortly.")
        identity = uuid4().hex
        entry = PreparedChatArchive(session_id)
        self.pending[identity] = entry
        try:
            yield identity, entry
            entry.expires_at = monotonic() + self.ttl_seconds
        except BaseException:
            self.pending.pop(identity, None)
            if entry.archive is not None:
                entry.archive.close()
            raise

    def take(self, session_id: str, identity: str) -> BinaryIO | None:
        self.prune()
        entry = self.pending.get(identity)
        if entry is None or entry.session_id != session_id or entry.archive is None:
            return None
        del self.pending[identity]
        return entry.archive

    def prune(self) -> None:
        for identity, entry in list(self.pending.items()):
            if entry.archive is not None and entry.expires_at <= monotonic():
                entry.archive.close()
                del self.pending[identity]

    def close(self) -> None:
        for entry in self.pending.values():
            if entry.archive is not None:
                entry.archive.close()
        self.pending.clear()


class ChatSessionNotFoundError(Exception):
    """The session is missing, expired, or owned by another browser."""


def _filename(value: str) -> str:
    name = PurePosixPath(value.replace("\\", "/")).name
    return re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", name).strip(" .")[:180] or "attachment"


def _json(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")


def _entry(path: str, milliseconds: int, *, compressed=True) -> ZipInfo:
    date = datetime.fromtimestamp(milliseconds / 1000, UTC)
    date = date.replace(year=max(1980, min(2107, date.year)))
    entry = ZipInfo(path, date.timetuple()[:6])
    entry.create_system = 3
    entry.external_attr = 0o100644 << 16
    entry.compress_type = ZIP_DEFLATED if compressed else ZIP_STORED
    return entry


def _files(connection, session_id: str) -> list[dict]:
    rows = connection.execute(
        "SELECT id, kind, source_id, run_id, filename, media_type, octet_length(data), "
        "extract(epoch FROM created_at), extract(epoch FROM removed_at) FROM chat_files "
        "WHERE session_id = %s ORDER BY created_at, id",
        (session_id,),
    ).fetchall()
    return [
        {
            "id": str(identity),
            "kind": kind,
            "source_id": source,
            "run_id": run,
            "filename": filename,
            "media_type": media_type,
            "bytes": size,
            "created_at": round(float(created) * 1000),
            "removed_at": None if removed is None else round(float(removed) * 1000),
            "path": f"attachments/{_filename(kind)}/{identity}/{_filename(filename)}",
        }
        for identity, kind, source, run, filename, media_type, size, created, removed in rows
    ]


def read_file_chunk(connection, session_id: str, file_id: str, offset: int, length: int) -> bytes:
    row = connection.execute(
        "SELECT substring(data FROM %s FOR %s) FROM chat_files WHERE session_id = %s AND id = %s",
        (offset + 1, length, session_id, file_id),
    ).fetchone()
    if row is None:
        raise OSError("A session file disappeared during export")
    return row[0]


def _documents(snapshot, files):
    if files:
        # Point transcript downloads at the copies inside this archive. Render
        # from a copy so the links stay out of chat.json's exported snapshot.
        urls = {}
        workbook_urls = {}
        for file in files:
            if file["kind"] == "upload":
                url = quote(file["path"], safe="/")
                # Upload events name each version by its sandbox path, which includes the upload ID.
                upload = SandboxAttachment(file["filename"], file["media_type"], None, id=file["source_id"])
                urls[attachment_path(upload, 0)] = url
                # The current file list has only filenames. A later upload of an active filename
                # is renamed, so the newest version of a filename is the active one.
                urls[file["filename"]] = url
            elif file["kind"] == "optimizer-workbook":
                workbook_urls[file["source_id"]] = quote(file["path"], safe="/")
        metadata = {**(snapshot.get("metadata") or {}), "file_urls": urls, "optimizer_workbook_urls": workbook_urls}
        snapshot = {**snapshot, "metadata": metadata}
    html = build_saved_chat_export(snapshot, "html")
    markdown = build_saved_chat_export(snapshot, "markdown")
    if files:
        # Link the index like the uploaded-file entries, with the same escaping and new-tab targets.
        rows = []
        for file in files:
            removed = ", removed" if file["removed_at"] is not None else ""
            link = {"label": f"{file['filename']} ({file['kind']}{removed})", "url": quote(file["path"], safe="/")}
            rows.append((link, f" ({file['bytes']} bytes)"))
        index = (
            '<section class="proposal" aria-label="Session files"><h2>Session files</h2><ul>'
            + "".join(f"<li>{_file_html(link)}{size}</li>" for link, size in rows)
            + "</ul></section>\n"
        )
        html = html.replace("  </main>", "    " + index + "  </main>")
        markdown += "\n## Session files\n\n" + "".join(f"- {_file_markdown(link)}{size}\n" for link, size in rows)
    return html, markdown


def write_chat_archive(history: ChatHistory, session_id: str, output: IO[bytes], *, owner: str | None = None) -> None:
    """Write one snapshot without loading a whole file or the ZIP into memory."""
    try:
        UUID(session_id)
    except ValueError as exc:
        raise ChatSessionNotFoundError("Chat session not found.") from exc
    with history._connect() as connection:
        connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        row = connection.execute(
            "SELECT owner_hash, state, extract(epoch FROM expires_at) FROM chat_sessions "
            "WHERE id = %s AND expires_at > now()",
            (session_id,),
        ).fetchone()
        if row is None or (owner is not None and row[0] != _owner_hash(owner)):
            raise ChatSessionNotFoundError("Chat session not found.")
        if not isinstance(row[1].get("schedule_spec_yaml"), str):
            raise ChatSessionNotFoundError("Chat session not found.")
        snapshot = history.export_snapshot(connection, session_id)
        if snapshot is None:
            raise ChatSessionNotFoundError("Chat session not found.")
        state = row[1]
        snapshot = {**snapshot, "session_state": state, "expires_at": round(float(row[2]) * 1000)}
        files = _files(connection, session_id)
        at = max([snapshot["snapshot_at"], *(file["removed_at"] or file["created_at"] for file in files)])
        snapshot["snapshot_at"] = at
        html, markdown = _documents(snapshot, files)
        with ZipFile(output, "w", allowZip64=True) as archive:
            for filename, content in (
                ("chat.html", html.encode("utf-8")),
                ("chat.md", markdown.encode("utf-8")),
                ("chat.json", _json(snapshot)),
                ("schedule-spec.yaml", state["schedule_spec_yaml"].encode("utf-8")),
            ):
                archive.writestr(_entry(filename, at), content)
            for file in files:
                digest = hashlib.sha256()
                compressed = file["media_type"].startswith("text/") or file["media_type"] in {
                    "application/json",
                    "application/yaml",
                }
                with archive.open(
                    _entry(file["path"], at, compressed=compressed), "w", force_zip64=True
                ) as destination:
                    offset = 0
                    while offset < file["bytes"]:
                        chunk = read_file_chunk(
                            connection, session_id, file["id"], offset, min(FILE_CHUNK_BYTES, file["bytes"] - offset)
                        )
                        if not chunk:
                            raise OSError("A session file is incomplete")
                        destination.write(chunk)
                        digest.update(chunk)
                        offset += len(chunk)
                file["sha256"] = digest.hexdigest()
            manifest = {
                "schema_version": 1,
                "session_id": session_id,
                "snapshot_at": at,
                "expires_at": snapshot["expires_at"],
                "files": files,
                "unfinished_runs": [run["id"] for run in snapshot["runs"] if run["status"] == "running"],
            }
            archive.writestr(_entry("manifest.json", at), _json(manifest))


def create_chat_archive(history: ChatHistory, session_id: str, *, owner: str | None = None) -> BinaryIO:
    """Return a disk-backed ZIP. The response owns and closes this temporary file."""
    output = tempfile.TemporaryFile(mode="w+b")  # noqa: SIM115 - ownership transfers to the response.
    try:
        write_chat_archive(history, session_id, output, owner=owner)
        output.seek(0)
        # Windows TemporaryFile wraps the binary stream and forwards its methods.
        return cast(BinaryIO, output)
    except BaseException:
        output.close()
        raise


class ChatArchiveResponse(StreamingResponse):
    """Stream a disk-backed archive and close it even when the client disconnects."""

    def __init__(self, archive: BinaryIO, filename: str) -> None:
        self.archive = archive
        size = archive.seek(0, 2)
        archive.seek(0)

        def chunks():
            while chunk := archive.read(FILE_CHUNK_BYTES):
                yield chunk

        super().__init__(
            chunks(),
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Length": str(size),
                "Cache-Control": "no-store",
            },
        )

    async def __call__(self, scope, receive, send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.archive.close()
