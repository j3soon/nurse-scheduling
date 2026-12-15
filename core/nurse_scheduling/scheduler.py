"""Main scheduling pipeline: parse input, build model, solve, and export."""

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

import logging
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from typing import Any, NamedTuple

from . import exporter, preference_types
from .context import Context
from .loader import load_schedule_spec
from .model_build_stats import ModelBuildStats, emit_model_build_stats, start_model_build_step
from .solver_interface import SchedulePhaseProgress, ScheduleProgress, SolverStatus

logger = logging.getLogger(__name__)

ORTOOLS_CP_SAT_SOLVER = "ortools/cp-sat"
ORTOOLS_MPSOLVER_API = "mpsolver"
ORTOOLS_MPSOLVER_MIP_ENGINES = ("cbc", "scip", "cp-sat", "bop")
ORTOOLS_MPSOLVER_SOLVERS = tuple(f"ortools/{ORTOOLS_MPSOLVER_API}/{engine}" for engine in ORTOOLS_MPSOLVER_MIP_ENGINES)
ORTOOLS_MATHOPT_API = "mathopt"
ORTOOLS_MATHOPT_MIP_ENGINES = ("gscip", "cp-sat", "highs")
ORTOOLS_MATHOPT_SOLVERS = tuple(f"ortools/{ORTOOLS_MATHOPT_API}/{engine}" for engine in ORTOOLS_MATHOPT_MIP_ENGINES)
PULP_ENGINES = ("cbc", "cuopt", "glpk", "highs", "scip")
PULP_SOLVERS = tuple(f"pulp/{engine}" for engine in PULP_ENGINES)
SUPPORTED_SOLVER_CHOICES = (
    ORTOOLS_CP_SAT_SOLVER,
    *ORTOOLS_MPSOLVER_SOLVERS,
    *ORTOOLS_MATHOPT_SOLVERS,
    *PULP_SOLVERS,
)
SOLVER_SELECTOR_HELP = (
    "Solver selector (ortools/cp-sat, ortools/mpsolver/cbc, ortools/mpsolver/scip, "
    "ortools/mpsolver/cp-sat, ortools/mpsolver/bop, ortools/mathopt/gscip, "
    "ortools/mathopt/cp-sat, ortools/mathopt/highs, pulp/cbc, pulp/cuopt, pulp/glpk, pulp/highs, "
    "or pulp/scip)."
)


@dataclass(frozen=True)
class SolverSelector:
    """Normalized solver selector components."""

    backend: str
    api: str | None
    engine: str
    normalized: str


def normalize_solver_selector(solver: str) -> SolverSelector:
    """Normalize a public solver selector."""
    normalized = solver.strip().lower()
    parts = normalized.split("/")

    if parts == ["ortools", "cp-sat"]:
        return SolverSelector(backend="ortools", api="cp-sat", engine="cp-sat", normalized=ORTOOLS_CP_SAT_SOLVER)

    if len(parts) == 3 and parts[:2] == ["ortools", ORTOOLS_MPSOLVER_API]:
        engine = parts[2]
        if engine in ORTOOLS_MPSOLVER_MIP_ENGINES:
            return SolverSelector(
                backend="ortools",
                api=ORTOOLS_MPSOLVER_API,
                engine=engine,
                normalized=f"ortools/{ORTOOLS_MPSOLVER_API}/{engine}",
            )
        raise ValueError(f"Unsupported OR-Tools MPSolver engine: {engine!r}")

    if len(parts) == 3 and parts[:2] == ["ortools", ORTOOLS_MATHOPT_API]:
        engine = parts[2]
        if engine in ORTOOLS_MATHOPT_MIP_ENGINES:
            return SolverSelector(
                backend="ortools",
                api=ORTOOLS_MATHOPT_API,
                engine=engine,
                normalized=f"ortools/{ORTOOLS_MATHOPT_API}/{engine}",
            )
        raise ValueError(f"Unsupported OR-Tools MathOpt engine: {engine!r}")

    if len(parts) == 2 and normalized in PULP_SOLVERS:
        return SolverSelector(backend="pulp", api=None, engine=parts[1], normalized=normalized)

    raise ValueError(f"Unsupported solver configuration: {solver!r}")


class ScheduleResult(NamedTuple):
    """Typed result returned by the scheduling application service."""

    dataframe: Any | None
    solution: dict[tuple[int, int, int], int | float] | None
    score: int | None
    solver_status: str
    cell_export_info: Any | None


def _emit_phase_progress(
    progress_callback: Callable[[ScheduleProgress], None] | None,
    code: str,
    message: str,
    started_at: float,
) -> None:
    if progress_callback is None:
        return
    progress_callback(
        SchedulePhaseProgress(
            source="scheduler:phase",
            code=code,
            message=message,
            elapsedSeconds=round(time.monotonic() - started_at, 3),
        )
    )


def schedule(
    file_content: bytes,
    deterministic=False,
    avoid_solution=None,
    prettify=False,
    timeout: int | None = None,
    solver: str = "ortools/cp-sat",
    progress_callback: Callable[[ScheduleProgress], None] | None = None,
    should_stop: Callable[[], bool] | None = None,
    model_build_stats_callback: Callable[[ModelBuildStats], None] | None = None,
    forced_solution: Mapping[tuple[int, int, int], int] | None = None,
) -> ScheduleResult:
    progress_started_at = time.monotonic()
    _emit_phase_progress(
        progress_callback,
        "loading_scenario",
        "Loading Schedule Spec",
        progress_started_at,
    )
    logger.info("Loading scenario from file content...")
    scenario = load_schedule_spec(file_content)

    _emit_phase_progress(progress_callback, "parsing_data", "Parsing Schedule Spec", progress_started_at)
    logger.info("Extracting scenario data...")
    ctx = Context.from_validated(scenario)
    del scenario

    _emit_phase_progress(progress_callback, "initializing_solver", "Initializing solver model", progress_started_at)
    logger.info("Initializing solver model...")

    solver_selector = normalize_solver_selector(solver)

    # Initialize the solver based on backend provider + engine
    if solver_selector.normalized == ORTOOLS_CP_SAT_SOLVER:
        from .solver_ortools_cp_sat import ORToolsSolver

        logger.info(
            "Using solver backend=%s api=%s engine=%s",
            solver_selector.backend,
            solver_selector.api,
            solver_selector.engine,
        )
        ctx.solver = ORToolsSolver()
    elif solver_selector.backend == "ortools" and solver_selector.api == ORTOOLS_MPSOLVER_API:
        from .solver_ortools_linear import ORToolsLinearSolver

        logger.info(
            "Using solver backend=%s api=%s engine=%s selector=%s",
            solver_selector.backend,
            solver_selector.api,
            solver_selector.engine,
            solver_selector.normalized,
        )
        ctx.solver = ORToolsLinearSolver(engine=solver_selector.engine)
    elif solver_selector.backend == "ortools" and solver_selector.api == ORTOOLS_MATHOPT_API:
        from .solver_ortools_mathopt import ORToolsMathOptSolver

        logger.info(
            "Using solver backend=%s api=%s engine=%s selector=%s",
            solver_selector.backend,
            solver_selector.api,
            solver_selector.engine,
            solver_selector.normalized,
        )
        ctx.solver = ORToolsMathOptSolver(engine=solver_selector.engine)
    elif solver_selector.backend == "pulp" and solver_selector.engine == "cbc":
        from .solver_pulp_cbc import PuLPSolver

        logger.info("Using solver backend=%s engine=%s", solver_selector.backend, solver_selector.engine)
        ctx.solver = PuLPSolver()
    elif solver_selector.backend == "pulp" and solver_selector.engine == "cuopt":
        from .solver_pulp_cuopt import PuLPCuOptSolver

        logger.info("Using solver backend=%s engine=%s", solver_selector.backend, solver_selector.engine)
        ctx.solver = PuLPCuOptSolver()
    elif solver_selector.backend == "pulp" and solver_selector.engine == "glpk":
        from .solver_pulp_glpk import PuLPGLPKSolver

        logger.info("Using solver backend=%s engine=%s", solver_selector.backend, solver_selector.engine)
        ctx.solver = PuLPGLPKSolver()
    elif solver_selector.backend == "pulp" and solver_selector.engine in {"highs", "scip"}:
        from .solver_pulp_python import PuLPHiGHSSolver, PuLPSCIPSolver

        solver_classes = {
            "highs": PuLPHiGHSSolver,
            "scip": PuLPSCIPSolver,
        }
        logger.info("Using solver backend=%s engine=%s", solver_selector.backend, solver_selector.engine)
        ctx.solver = solver_classes[solver_selector.engine]()
    else:
        raise ValueError(f"Unsupported solver configuration: {solver!r}")

    _emit_phase_progress(progress_callback, "creating_shift_variables", "Creating shift variables", progress_started_at)
    logger.info("Creating shift variables...")
    step_started_at, start_counts = start_model_build_step(model_build_stats_callback, ctx)
    # Ref: https://developers.google.com/optimization/scheduling/employee_scheduling
    # In the following code, we always use the convention of (d, s, p)
    # to represent the index of (day, shift_type, person).
    # The object will not be abbreviated as (d, s, p) to avoid confusion.
    # Every combination exists, so downstream code can iterate the dimensions
    # directly instead of constructing separate membership lookup maps.
    for d in range(ctx.n_days):
        for s in range(ctx.n_shift_types):
            for p in range(ctx.n_people):
                var_name = f"shift_d{d}_s{s}_p{p}"
                ctx.model_vars[var_name] = ctx.shifts[(d, s, p)] = ctx.solver.new_bool_var(var_name)
    emit_model_build_stats(
        model_build_stats_callback,
        ctx,
        "create_shift_variables",
        step_started_at,
        start_counts,
    )

    if forced_solution is not None:
        step_started_at, start_counts = start_model_build_step(model_build_stats_callback, ctx)
        expected_keys = set(ctx.shifts)
        provided_keys = set(forced_solution)
        missing_keys = expected_keys - provided_keys
        unexpected_keys = provided_keys - expected_keys
        if missing_keys or unexpected_keys:
            raise ValueError(
                "Forced solution keys must exactly match the schedule shift variables: "
                f"{len(missing_keys)} missing and {len(unexpected_keys)} unexpected."
            )
        logger.info("Forcing solution...")
        for key, shift_var in ctx.shifts.items():
            value = forced_solution[key]
            if value not in (0, 1):
                raise ValueError(f"Invalid forced solution value: {value}")
            ctx.solver.add_constraint(shift_var == value)
        emit_model_build_stats(
            model_build_stats_callback,
            ctx,
            "force_solution",
            step_started_at,
            start_counts,
        )

    if avoid_solution is not None:
        step_started_at, start_counts = start_model_build_step(model_build_stats_callback, ctx)
        avoid_solution_vars = []
        logger.info("Avoiding solution...")
        for d, s, p in ctx.shifts:
            if avoid_solution[(d, s, p)] == 0:
                avoid_solution_vars.append(ctx.shifts[(d, s, p)])
            elif avoid_solution[(d, s, p)] == 1:
                avoid_solution_vars.append(ctx.solver.negate(ctx.shifts[(d, s, p)]))
            else:
                raise ValueError(f"Invalid value: {avoid_solution[(d, s, p)]}")
        # Add constraint that at least one variable must be different from the solution to avoid
        ctx.solver.add_bool_or(avoid_solution_vars)
        emit_model_build_stats(
            model_build_stats_callback,
            ctx,
            "avoid_solution",
            step_started_at,
            start_counts,
        )

    _emit_phase_progress(progress_callback, "creating_off_variables", "Creating off variables", progress_started_at)
    logger.info("Creating off variables...")
    step_started_at, start_counts = start_model_build_step(model_build_stats_callback, ctx)
    for d in range(ctx.n_days):
        for p in range(ctx.n_people):
            dp_shifts_sum = sum(ctx.shifts[(d, s, p)] for s in range(ctx.n_shift_types))
            var_name = f"off_d{d}_p{p}"
            ctx.model_vars[var_name] = ctx.offs[(d, p)] = ctx.solver.new_bool_var(var_name)
            # This defines OFF and enforces at most one shift per person per day.
            # Previously, OFF was defined separately as:
            #   ctx.solver.create_bool_var_with_constraint(
            #       var_name, dp_shifts_sum, Operator.EQ, 0, (0, ctx.n_shift_types)
            #   )
            # and the at-most-one preference added:
            #   dp_shifts_sum <= 1
            ctx.solver.add_constraint(ctx.offs[(d, p)] + dp_shifts_sum == 1)
    emit_model_build_stats(
        model_build_stats_callback,
        ctx,
        "create_off_variables",
        step_started_at,
        start_counts,
    )

    _emit_phase_progress(
        progress_callback,
        "adding_preferences",
        "Adding preferences and constraints",
        progress_started_at,
    )
    logger.info("Adding preferences (including constraints)...")
    # TODO: Check no duplicated preferences
    # TODO: Check no overlapping preferences
    for i, preference in enumerate(ctx.scenario.preferences):
        step_started_at, start_counts = start_model_build_step(
            model_build_stats_callback,
            ctx,
        )
        preference_types.apply_preference(
            ctx,
            preference,
            ctx.compiled_schedule_spec.preferences[i],
            i,
        )
        emit_model_build_stats(
            model_build_stats_callback,
            ctx,
            "add_preference",
            step_started_at,
            start_counts,
            preference_index=i,
            preference_type=preference.type,
        )

    # Define objective (i.e., soft constraints)
    ctx.solver.set_objective(ctx.objective, maximize=True)

    logger.info("Initializing solver...")

    has_alert_rules = any(
        compiled_rule.rule.type == "cell" and compiled_rule.rule.alert
        for compiled_rule in ctx.compiled_schedule_spec.export.formatting
    )
    if (prettify or has_alert_rules) and progress_callback is not None:

        def progress_callback_with_export(payload: ScheduleProgress) -> None:
            if isinstance(payload, SchedulePhaseProgress) or not payload.assignment_available:
                progress_callback(payload)
                return
            if prettify:
                df, cell_export_info = exporter.get_people_versus_date_dataframe(ctx, prettify=True)
                payload = replace(payload, df=df, cell_export_info=cell_export_info)
                alerts = cell_export_info.get("alerts")
            else:
                alerts = exporter.find_alerts(ctx)
            progress_callback(replace(payload, alertCount=None if alerts is None else len(alerts)))

    else:
        progress_callback_with_export = progress_callback

    _emit_phase_progress(progress_callback, "solving", "Solving schedule", progress_started_at)
    logger.info("Solving and showing partial results...")
    status = ctx.solver.solve(
        timeout=timeout,
        deterministic=deterministic,
        progress_callback=progress_callback_with_export,
        should_stop=should_stop,
    )

    # Get status name
    ctx.solver_status = ctx.solver.get_status_name()
    logger.info(f"Status: {ctx.solver_status}")

    found = status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    # Ref: https://developers.google.com/optimization/cp/cp_solver
    if status == SolverStatus.OPTIMAL:
        logger.info("Optimal solution found!")
    elif status == SolverStatus.FEASIBLE:
        logger.info("Feasible solution found!")
    elif status == SolverStatus.INFEASIBLE:
        logger.info("Proven infeasible!")
    elif status == SolverStatus.MODEL_INVALID:
        logger.info("Model invalid!")
        logger.info("Validation Info:")
        logger.info(ctx.solver.validate_model())
    elif status == SolverStatus.UNKNOWN:
        logger.info("No solution found before the solver stopped!")
    else:
        raise ValueError(f"Unexpected solver status: {ctx.solver_status}")

    logger.info("Statistics:")
    stats = ctx.solver.get_statistics()
    for key, value in stats.items():
        logger.info(f"  - {key}: {value}")

    if not found:
        logger.info("Done.")
        return ScheduleResult(None, None, None, ctx.solver_status, None)

    logger.debug("Variables:")
    for k, v in ctx.model_vars.items():
        try:
            logger.debug(f"  - {k}: {ctx.solver.get_value(v)}")
        except Exception as e:  # noqa: BLE001
            logger.debug(f"  - {k}: [Error: {e}]")
    if found:
        logger.debug("Reports:")
        for report in ctx.reports:
            val = ctx.solver.get_value(report.variable)
            if report.skip_condition(val):
                continue
            logger.debug(f"  - {report.description}: {val}")

    logger.info("Done.")

    _emit_phase_progress(progress_callback, "exporting", "Preparing schedule output", progress_started_at)
    df, cell_export_info = exporter.get_people_versus_date_dataframe(ctx, prettify=prettify)
    solution = {}
    for d, s, p in ctx.shifts:
        solution[(d, s, p)] = ctx.solver.get_value(ctx.shifts[(d, s, p)])
    # TODO: Better way to return?
    return ScheduleResult(df, solution, ctx.solver.get_objective_value(), ctx.solver_status, cell_export_info)
