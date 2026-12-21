import json
import tempfile
import unittest
import warnings
from unittest.mock import patch
from pathlib import Path
from datetime import date
from zipfile import ZIP_DEFLATED, ZipFile

import build_backlog_data as backlog


def _build_payload(path: Path) -> dict[str, object]:
    return backlog.build_payload(path, history_start=None, history_end=None)


class BacklogCliDefaultsTest(unittest.TestCase):
    def test_default_input_is_sbertrack_full_history_export(self) -> None:
        args = backlog.parse_args([])

        self.assertEqual(args.input.name, "sbertrack_all_full_history_to_export.xlsx")
        self.assertEqual(args.history_start.isoformat(), "2026-02-01")
        self.assertEqual(args.history_end.isoformat(), "2026-09-30")

    def test_kpds_classification_applies_only_to_listed_imported_tickets(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tickets.xlsx"
            row = {
                "Created": "2026-08-01", "Resolved": "", "Status": "Open",
                "Issue key": "kpds-1051", "direction": "Отчеты",
                "scenario": "excel_reports", "team": "Личная защита Плюс",
            }
            _write_minimal_xlsx(path, [row, {**row, "Issue key": "KPDS-1052"}])
            payload = backlog.build_payload(path)

        august = _month(payload, "2026-08")
        self.assertEqual(august["createdCount"], 2)
        self.assertEqual(_category(august["scenarios"], "customer_experience_analytics")["count"], 1)
        self.assertEqual(_category(august["scenarios"], "excel_reports")["count"], 1)


class WorkbookSheetDiscoveryTest(unittest.TestCase):
    def test_sheet_element_is_not_used_as_a_boolean(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "workbook.zip"
            with ZipFile(path, "w", ZIP_DEFLATED) as archive:
                archive.writestr(
                    "xl/workbook.xml",
                    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                    '<sheets><sheet name="Tickets" sheetId="1" r:id="rId1"/></sheets></workbook>',
                )
                archive.writestr(
                    "xl/_rels/workbook.xml.rels",
                    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
                    'Target="worksheets/sheet1.xml"/></Relationships>',
                )
            with ZipFile(path) as archive, warnings.catch_warnings(record=True) as caught:
                warnings.simplefilter("always")
                self.assertEqual(backlog._sheet_paths(archive), [("Tickets", "xl/worksheets/sheet1.xml")])
            self.assertFalse(any("truth value" in str(warning.message) for warning in caught))

    def test_output_four_blank_product_rows_map_to_oms(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base = root / "base.xlsx"
            _write_minimal_xlsx(base, [{
                "Created": "2026-03-01", "Resolved": "", "Status": "Open",
                "Issue key": "BASE-1", "direction": "Отчеты", "scenario": "excel_reports", "team": "Другая команда",
            }])
            incoming = root / "output (4).xlsx"
            _write_minimal_xlsx(incoming, [{
                "Created": "2026-07-01", "Resolved": "", "Status": "Open",
                "Issue key": "FXPMDATA-9001", "direction": "Аналитика", "scenario": "metrics_calculation", "product": "",
            }])
            rows, _, audit = backlog.read_ticket_sources(base, [incoming])

        self.assertEqual(rows[-1]["team"], "ОМС")
        source = audit["additionalSources"][0]
        self.assertEqual(source["mappedMissingTeamRows"], 1)
        self.assertEqual(source["byTeam"]["ОМС"]["acceptedRows"], 1)


def _column_name(index: int) -> str:
    name = ""
    while index:
        index, remainder = divmod(index - 1, 26)
        name = chr(65 + remainder) + name
    return name


def _xml_text(value: object) -> str:
    return (
        str(value)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def _write_minimal_xlsx(path: Path, rows: list[dict[str, object]], *, date_1904: bool = False) -> None:
    """Write the tiny OOXML subset needed by pandas/openpyxl, using stdlib only."""
    headers = list(rows[0])
    sheet_rows = [headers, *[[row.get(header, "") for header in headers] for row in rows]]
    row_xml = []
    for row_number, values in enumerate(sheet_rows, start=1):
        cells = []
        for column_number, value in enumerate(values, start=1):
            if value in (None, ""):
                continue
            reference = f"{_column_name(column_number)}{row_number}"
            cells.append(
                f'<c r="{reference}" t="inlineStr"><is><t>{_xml_text(value)}</t></is></c>'
            )
        row_xml.append(f'<row r="{row_number}">{"".join(cells)}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetData>{"".join(row_xml)}</sheetData></worksheet>'
    )

    with ZipFile(path, "w", ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            '</Types>',
        )
        archive.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            '</Relationships>',
        )
        archive.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            + ('<workbookPr date1904="1"/>' if date_1904 else '')
            + '<sheets><sheet name="Tickets" sheetId="1" r:id="rId1"/></sheets></workbook>',
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            '</Relationships>',
        )
        archive.writestr("xl/worksheets/sheet1.xml", sheet_xml)


def _ticket_workbook(root: Path) -> Path:
    path = root / "tips_tickets.xlsx"
    common = {
        "team": "СберЧаевые",
        "direction": "product_analytics",
        "Summary": "Секретный клиент и внутренний проект",
        "Assignee": "Иван Иванов <ivan@example.test>",
        "Reporter": "Мария Петрова <maria@example.test>",
    }
    _write_minimal_xlsx(
        path,
        [
            {
                **common,
                "Created": "2024-01-31",
                "Resolved": "2024-03-01",
                "Status": "Done",
                "Issue key": "SECRET-1",
                "scenario": "metric_calculation",
            },
            {
                **common,
                "Created": "2024-02-15",
                "Resolved": "",
                "Status": "In Progress",
                "Issue key": "SECRET-2",
                "scenario": "metrics_calculation",
            },
            {
                **common,
                "Created": "2024-03-31",
                "Resolved": "2024-03-31",
                "Status": "Cancelled",
                "Issue key": "SECRET-CANCELLED",
                "direction": "must_not_appear",
                "scenario": "AI",
            },
        ],
    )
    return path


def _quarter_workbook(root: Path) -> Path:
    path = root / "quarter_tickets.xlsx"
    private = {
        "team": "СберЧаевые",
        "Summary": "Секретная квартальная инициатива",
        "Assignee": "Пётр Секретов <petr@example.test>",
        "Reporter": "Скрытый Автор <author@example.test>",
    }
    _write_minimal_xlsx(
        path,
        [
            {
                **private,
                "Created": "2023-12-20",
                "Resolved": "2024-04-10",
                "Status": "Done",
                "Issue key": "PRIVATE-ACROSS",
                "direction": "Аналитика",
                "scenario": "root_cause_analysis",
            },
            {
                **private,
                "Created": "2024-01-01",
                "Resolved": "2024-01-01",
                "Status": "Done",
                "Issue key": "PRIVATE-ONE",
                "direction": "Аналитика",
                "scenario": "growth_factors_research",
            },
            {
                **private,
                "Created": "2024-01-10",
                "Resolved": "2024-01-13",
                "Status": "Done",
                "Issue key": "PRIVATE-FOUR",
                "direction": "Поддержка",
                "scenario": "exports_to_excel",
            },
            {
                **private,
                "Created": "2024-02-01",
                "Resolved": "2024-02-08",
                "Status": "Done",
                "Issue key": "PRIVATE-EIGHT",
                "direction": "Поддержка",
                "scenario": "excel_automatic_reports",
            },
            {
                **private,
                "Created": "2024-01-20",
                "Resolved": "2024-01-21",
                "Status": "Done",
                "Issue key": "PRIVATE-TWO",
                "direction": "Поддержка",
                "scenario": "excel_reports",
            },
            {
                **private,
                "Created": "2024-03-01",
                "Resolved": "",
                "Status": "In Progress",
                "Issue key": "PRIVATE-OPEN",
                "direction": "",
                "scenario": "private_customer_scenario",
            },
            {
                **private,
                "Created": "2024-04-15",
                "Resolved": "2024-04-15",
                "Status": "Cancelled",
                "Issue key": "PRIVATE-ASOF",
                "direction": "Не должно попасть",
                "scenario": "AI",
            },
        ],
    )
    return path


def _discovery_goal_workbook(root: Path) -> Path:
    path = root / "discovery_goal.xlsx"
    rows = []
    for index in range(5):
        rows.append(
            {
                "team": "СберЧаевые",
                "Created": f"2024-01-0{index + 1}",
                "Resolved": f"2024-01-0{index + 1}",
                "Status": "Done",
                "Issue key": f"SYNTHETIC-{index + 1}",
                "direction": "Аналитика" if index < 2 else "Поддержка",
                "scenario": "growth_factors_research" if index < 2 else "project_management",
                "Summary": "Не публиковать исходную задачу",
            }
        )
    _write_minimal_xlsx(path, rows)
    return path


def _multi_team_workbook(root: Path) -> Path:
    path = root / "multi_team.xlsx"
    _write_minimal_xlsx(
        path,
        [
            {
                "team": "СберЧаевые",
                "Created": "2024-01-01",
                "Resolved": "2024-01-02",
                "Status": "Done",
                "Issue key": "SHARED-1",
                "direction": "Аналитика",
                "scenario": "AI",
            },
            {
                "team": "СберЧаевые",
                "Created": "2024-01-01",
                "Resolved": "2024-01-02",
                "Status": "Done",
                "Issue key": "SHARED-1",
                "direction": "Аналитика",
                "scenario": "AI",
            },
            {
                "team": "Объект Авто",
                "Created": "2024-02-01",
                "Resolved": "2024-02-01",
                "Status": "Решен",
                "Issue key": "SHARED-1",
                "direction": "Поддержка",
                "scenario": "social_communication",
            },
            {
                "team": "Объект Авто",
                "Created": "2024-02-02",
                "Resolved": "",
                "Status": "Выполнен",
                "Issue key": "OBJECT-OPEN",
                "direction": "",
                "scenario": "",
            },
            {
                "team": "Объект Авто",
                "Created": "2024-02-03",
                "Resolved": "",
                "Status": "In Progress",
                "Issue key": "",
                "direction": "Поддержка",
                "scenario": "AI",
            },
            {
                "team": "Объект Авто",
                "Created": "2024-02-04",
                "Resolved": "2024-02-04",
                "Status": "Отменен",
                "Issue key": "OBJECT-CANCELLED",
                "direction": "Поддержка",
                "scenario": "AI",
            },
        ],
    )
    return path


def _month(payload: dict, key: str) -> dict:
    return next(month for month in payload["months"] if month["key"] == key)


def _category(items: list[dict], key: str) -> dict:
    return next(item for item in items if item["key"] == key)


def _quarter(payload: dict, key: str) -> dict:
    return next(quarter for quarter in payload["quarters"] if quarter["key"] == key)


class BuildBacklogDataTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.ticket_workbook = _ticket_workbook(Path(self.temporary_directory.name))

    def tearDown(self) -> None:
        self.temporary_directory.cleanup()

    def test_counts_each_ticket_only_in_its_created_month(self) -> None:
        payload = _build_payload(self.ticket_workbook)

        january = _month(payload, "2024-01")
        february = _month(payload, "2024-02")
        march = _month(payload, "2024-03")

        self.assertEqual(
            [january["totalCount"], february["totalCount"], march["totalCount"]],
            [1, 1, 0],
        )
        self.assertEqual(january["totalCount"], january["createdCount"])
        self.assertEqual(february["totalCount"], february["createdCount"])
        self.assertEqual(march["totalCount"], march["createdCount"])
        self.assertEqual(
            _category(january["scenarios"], "metrics_calculation")["count"], 1
        )
        self.assertEqual(
            _category(february["scenarios"], "metrics_calculation")["count"], 1
        )
        self.assertEqual(
            _category(march["scenarios"], "metrics_calculation")["count"], 0
        )
        # The January ticket resolved in March remains in its Created cohort.
        self.assertEqual(january["createdResolvedCount"], 1)
        self.assertEqual(january["createdOpenCount"], 0)
        self.assertEqual(february["createdResolvedCount"], 0)
        self.assertEqual(february["createdOpenCount"], 1)
        self.assertEqual(march["createdResolvedCount"], 0)
        self.assertEqual(march["createdOpenCount"], 0)
        self.assertEqual(march["resolvedCount"], 1)

        for month in payload["months"]:
            self.assertEqual(
                month["createdResolvedCount"] + month["createdOpenCount"],
                month["createdCount"],
            )

    def test_completed_created_cohort_requires_terminal_status_and_resolved_date(self) -> None:
        path = Path(self.temporary_directory.name) / "completion_statuses.xlsx"
        _write_minimal_xlsx(
            path,
            [
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-01",
                    "Resolved": "",
                    "Status": "Done",
                    "Issue key": "DONE-NO-DATE",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-02",
                    "Resolved": "",
                    "Status": "Resolved",
                    "Issue key": "RESOLVED-NO-DATE",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-03",
                    "Resolved": "2024-01-04",
                    "Status": "In Progress",
                    "Issue key": "DATE-WITHOUT-COMPLETED-STATUS",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-05",
                    "Resolved": "",
                    "Status": "Выполнен",
                    "Issue key": "DONE-LOCALIZED",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-06",
                    "Resolved": "",
                    "Status": "Решен",
                    "Issue key": "RESOLVED-LOCALIZED",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-07",
                    "Resolved": "2024-01-08",
                    "Status": "Done",
                    "Issue key": "DONE-WITH-DATE",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
            ],
        )

        payload = _build_payload(path)
        january = _month(payload, "2024-01")
        quarter = _quarter(payload, "2024-Q1")

        self.assertEqual(january["createdCount"], 6)
        self.assertEqual(january["createdResolvedCount"], 1)
        self.assertEqual(january["createdOpenCount"], 5)
        self.assertEqual(quarter["createdResolvedCount"], 1)
        self.assertEqual(quarter["createdOpenCount"], 5)

    def test_full_history_uses_later_resolved_snapshot_for_duplicate_issue(self) -> None:
        path = Path(self.temporary_directory.name) / "full_history_transition.xlsx"
        _write_minimal_xlsx(
            path,
            [
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-01",
                    "Resolved": "",
                    "Status": "In Progress",
                    "Issue key": "HISTORY-1",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-01",
                    "Resolved": "2024-02-03",
                    "Status": "Done",
                    "Issue key": "HISTORY-1",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
            ],
        )

        payload = _build_payload(path)

        self.assertEqual(payload["meta"]["includedTickets"], 1)
        self.assertEqual(payload["meta"]["terminalWithoutResolved"], 0)
        self.assertEqual(_month(payload, "2024-01")["createdResolvedCount"], 1)
        self.assertEqual(_month(payload, "2024-02")["resolvedCount"], 1)

    def test_default_history_start_excludes_older_created_tickets(self) -> None:
        path = Path(self.temporary_directory.name) / "history_cutoff.xlsx"
        _write_minimal_xlsx(
            path,
            [
                {
                    "team": "СберЧаевые",
                    "Created": "2026-01-31",
                    "Resolved": "2026-02-10",
                    "Status": "Done",
                    "Issue key": "BEFORE-CUTOFF",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
                {
                    "team": "СберЧаевые",
                    "Created": "2026-02-01",
                    "Resolved": "",
                    "Status": "In Progress",
                    "Issue key": "AT-CUTOFF",
                    "direction": "Поддержка",
                    "scenario": "project_management",
                },
            ],
        )

        payload = backlog.build_payload(path)

        self.assertEqual(payload["meta"]["historyStart"], "2026-02-01")
        self.assertEqual(payload["meta"]["includedTickets"], 1)
        self.assertEqual(payload["meta"]["excludedBeforeHistoryStart"], 1)
        self.assertEqual(payload["meta"]["totalTickets"], 2)
        self.assertEqual([month["key"] for month in payload["months"]], ["2026-02"])
        self.assertEqual(payload["months"][0]["createdCount"], 1)
        self.assertEqual(payload["months"][0]["resolvedCount"], 0)

    def test_explicit_history_end_excludes_and_censors_post_cutoff_data(self) -> None:
        path = Path(self.temporary_directory.name) / "history_end_cutoff.xlsx"
        common = {
            "team": "СберЧаевые",
            "direction": "Аналитика",
            "scenario": "AI",
        }
        _write_minimal_xlsx(
            path,
            [
                {
                    **common,
                    "Created": "2026-06-29",
                    "Resolved": "2026-06-30",
                    "Дата перехода в in_progress": "2026-06-20",
                    "Status": "Done",
                    "Issue key": "DONE-BY-CUTOFF",
                },
                {
                    **common,
                    "Created": "2026-06-30",
                    "Resolved": "2026-07-02",
                    "Дата перехода в in_progress": "2026-07-01",
                    "Status": "Done",
                    "Issue key": "DONE-AFTER-CUTOFF",
                },
                {
                    **common,
                    "Created": "2026-07-01",
                    "Resolved": "2026-07-03",
                    "Дата перехода в in_progress": "2026-07-02",
                    "Status": "Done",
                    "Issue key": "CREATED-AFTER-CUTOFF",
                },
            ],
        )

        source = backlog.read_tickets(path, history_end=date(2026,6,30))[0]
        censored = next(
            ticket
            for ticket in source.tickets
            if ticket.issue_key == "DONE-AFTER-CUTOFF"
        )
        self.assertIsNone(censored.resolved)
        self.assertIsNone(censored.in_progress)
        self.assertFalse(censored.completed_by_status)

        payload = backlog.build_payload(path, history_end=date(2026,6,30))
        quarter = _quarter(payload, "2026-Q2")

        self.assertEqual(payload["meta"]["historyEnd"], "2026-06-30")
        self.assertEqual(payload["meta"]["asOf"], "2026-06-30")
        self.assertEqual(payload["meta"]["totalTickets"], 3)
        self.assertEqual(payload["meta"]["includedTickets"], 2)
        self.assertEqual(payload["meta"]["excludedAfterHistoryEnd"], 1)
        self.assertEqual(payload["meta"]["terminalWithoutResolved"], 0)
        self.assertEqual(payload["meta"]["medianCycleTimeDays"], 10)
        self.assertEqual(payload["meta"]["cycleTimeSampleCount"], 1)
        self.assertEqual([month["key"] for month in payload["months"]], ["2026-06"])
        self.assertEqual([item["key"] for item in payload["quarters"]], ["2026-Q2"])
        self.assertEqual(quarter["createdCount"], 2)
        self.assertEqual(quarter["createdResolvedCount"], 1)
        self.assertEqual(quarter["createdOpenCount"], 1)
        self.assertEqual(quarter["resolvedCount"], 1)
        self.assertEqual(quarter["cycleTimeSampleCount"], 1)

    def test_history_end_none_preserves_unbounded_legacy_behavior(self) -> None:
        path = Path(self.temporary_directory.name) / "unbounded_history_end.xlsx"
        _write_minimal_xlsx(
            path,
            [
                {
                    "team": "СберЧаевые",
                    "Created": "2026-06-30",
                    "Resolved": "2026-07-02",
                    "Дата перехода в in_progress": "2026-07-01",
                    "Status": "Done",
                    "Issue key": "LEGACY-UNBOUNDED",
                    "direction": "Аналитика",
                    "scenario": "AI",
                }
            ],
        )

        payload = backlog.build_payload(
            path,
            history_start=None,
            history_end=None,
        )

        self.assertIsNone(payload["meta"]["historyEnd"])
        self.assertEqual(payload["meta"]["excludedAfterHistoryEnd"], 0)
        self.assertEqual(payload["meta"]["asOf"], "2026-07-02")
        self.assertEqual(
            [month["key"] for month in payload["months"]],
            ["2026-06", "2026-07"],
        )
        self.assertEqual(_month(payload, "2026-06")["createdResolvedCount"], 1)
        self.assertEqual(_month(payload, "2026-07")["resolvedCount"], 1)

    def test_terminal_status_without_resolved_stays_open_at_history_end(self) -> None:
        path = Path(self.temporary_directory.name) / "missing_resolved_at_cutoff.xlsx"
        _write_minimal_xlsx(
            path,
            [
                {
                    "team": "СберЧаевые",
                    "Created": "2026-06-30",
                    "Resolved": "",
                    "Дата перехода в in_progress": "2026-06-29",
                    "Status": "Done",
                    "Issue key": "DONE-WITHOUT-RESOLVED",
                    "direction": "Аналитика",
                    "scenario": "AI",
                }
            ],
        )

        payload = backlog.build_payload(path)
        june = _month(payload, "2026-06")
        quarter = _quarter(payload, "2026-Q2")

        self.assertEqual(payload["meta"]["terminalWithoutResolved"], 1)
        self.assertEqual(june["createdResolvedCount"], 0)
        self.assertEqual(june["createdOpenCount"], 1)
        self.assertEqual(june["endBacklogCount"], 1)
        self.assertEqual(quarter["createdResolvedCount"], 0)
        self.assertEqual(quarter["createdOpenCount"], 1)
        self.assertEqual(quarter["endBacklogCount"], 1)

    def test_cycle_time_story_points_deduplication_and_privacy(self) -> None:
        path = Path(self.temporary_directory.name) / "delivery_metrics.xlsx"
        common = {
            "team": "СберЧаевые",
            "direction": "Аналитика",
            "scenario": "AI",
        }
        _write_minimal_xlsx(
            path,
            [
                {
                    **common,
                    "Created": "2026-02-01",
                    "Resolved": "",
                    "Дата перехода в in_progress": "",
                    "SP": "",
                    "Status": "In Progress",
                    "Issue key": "PRIVATE-LATER-SNAPSHOT",
                },
                {
                    **common,
                    "Created": "2026-02-01",
                    "Resolved": "2026-02-06",
                    "Дата перехода в in_progress": "2026-02-02",
                    "SP": "5",
                    "Status": "Done",
                    "Issue key": "PRIVATE-LATER-SNAPSHOT",
                },
                {
                    **common,
                    "Created": "2026-02-03",
                    "Resolved": "2026-02-08",
                    "Дата перехода в in_progress": "2026-02-04",
                    "SP": "estimated-text",
                    "Status": "Resolved",
                    "Issue key": "PRIVATE-TEXT-SP",
                },
                {
                    **common,
                    "Created": "2026-02-05",
                    "Resolved": "2026-02-07",
                    "Дата перехода в in_progress": "2026-02-09",
                    "SP": "",
                    "Status": "Done",
                    "Issue key": "PRIVATE-NEGATIVE-CYCLE",
                },
                {
                    **common,
                    "Created": "2026-02-10",
                    "Resolved": "",
                    "Дата перехода в in_progress": "2026-02-11",
                    "SP": "TBD",
                    "Status": "In Progress",
                    "Issue key": "PRIVATE-OPEN-SP",
                },
            ],
        )

        team_source = backlog.read_tickets(path)[0]
        deduplicated = next(
            ticket
            for ticket in team_source.tickets
            if ticket.issue_key == "PRIVATE-LATER-SNAPSHOT"
        )
        self.assertEqual(deduplicated.in_progress.isoformat(), "2026-02-02T00:00:00")
        self.assertEqual(deduplicated.story_points, "5")

        payload = backlog.build_payload(path)
        quarter = _quarter(payload, "2026-Q1")
        february = _month(payload, "2026-02")

        self.assertEqual(payload["meta"]["includedTickets"], 4)
        self.assertEqual(payload["meta"]["storyPointsFilledCount"], 3)
        self.assertEqual(payload["meta"]["storyPointsBaseCount"], 4)
        self.assertEqual(payload["meta"]["storyPointsFilledShare"], 75)
        self.assertEqual(payload["meta"]["medianCycleTimeDays"], 4)
        self.assertEqual(payload["meta"]["cycleTimeSampleCount"], 2)
        self.assertEqual(quarter["storyPointsFilledCount"], 3)
        self.assertEqual(quarter["storyPointsBaseCount"], 4)
        self.assertEqual(quarter["storyPointsFilledShare"], 75)
        self.assertEqual(quarter["medianCycleTimeDays"], 4)
        self.assertEqual(quarter["cycleTimeSampleCount"], 2)
        self.assertEqual(february["storyPointsFilledShare"], 75)
        self.assertEqual(february["medianCycleTimeDays"], 4)
        self.assertEqual(february["cycleTimeSampleCount"], 2)

        serialized = json.dumps(payload, ensure_ascii=False)
        for private_value in (
            "PRIVATE-LATER-SNAPSHOT",
            "PRIVATE-TEXT-SP",
            "PRIVATE-NEGATIVE-CYCLE",
            "PRIVATE-OPEN-SP",
            "estimated-text",
            "TBD",
            "2026-02-02T00:00:00",
        ):
            self.assertNotIn(private_value, serialized)

    def test_quarter_scenario_efficiency_uses_created_cohort(self) -> None:
        expected_benchmarks = {
            "AI": 2.11,
            "BI_bugfix": 0.82,
            "business_planning": 4.40,
            "business_requirements_composing": 2.10,
            "customer_experience_analytics": 4.28,
            "dashboard_improvements": 1.86,
            "dashboard_manual_data_update": 1.90,
            "dashboard_migration": 5.36,
            "data_marts": 0.62,
            "employee_trainings": 0.02,
            "excel_automatic_reports": 0.45,
            "excel_reports": 1.49,
            "exports_to_excel": 1.68,
            "exports_to_excel_regulator": 0.00,
            "financial_impact_estimation": 0.79,
            "growth_factors_research": 5.90,
            "knowledge_base_maintenance": 2.11,
            "manual_data_quality_control": 0.20,
            "methodology_dev": 1.00,
            "metrics_calculation": 1.25,
            "presentations": 3.88,
            "project_management": 4.54,
            "root_cause_analysis": 3.01,
            "social_communications": 0.29,
            "unknown": 0.03,
        }
        self.assertEqual(backlog.SCENARIO_CONTINUOUS_25TH_HOURS, expected_benchmarks)
        self.assertEqual(
            set(backlog.SCENARIO_CONTINUOUS_25TH_HOURS), set(backlog.SCENARIO_LABELS)
        )

        path = Path(self.temporary_directory.name) / "scenario_efficiency.xlsx"
        common = {
            "team": "СберЧаевые",
            "direction": "Аналитика",
            "Status": "Done",
        }
        _write_minimal_xlsx(
            path,
            [
                {
                    **common,
                    "Created": "2024-01-01 09:00:00",
                    "Resolved": "2024-01-02 00:00:00",
                    "Дата перехода в in_progress": "2024-01-01 12:00:00",
                    "Issue key": "AI-12-HOURS",
                    "scenario": "AI",
                },
                {
                    **common,
                    "Created": "2024-03-31 09:00:00",
                    "Resolved": "2024-04-02 00:00:00",
                    "Дата перехода в in_progress": "2024-03-31 11:00:00",
                    "Issue key": "AI-37-HOURS",
                    "scenario": "AI",
                },
                {
                    **common,
                    "Created": "2024-02-01 09:00:00",
                    "Resolved": "2024-02-02 00:00:00",
                    "Дата перехода в in_progress": "2024-02-03 00:00:00",
                    "Issue key": "AI-INVALID",
                    "scenario": "AI",
                },
                {
                    **common,
                    "Created": "2024-02-10 09:00:00",
                    "Resolved": "2024-02-12 10:00:00",
                    "Дата перехода в in_progress": "2024-02-10 10:00:00",
                    "Issue key": "DASHBOARD-48-HOURS",
                    "scenario": "dashboard_improvements",
                },
                {
                    **common,
                    "Created": "2024-04-01 09:00:00",
                    "Resolved": "2024-04-04 09:00:00",
                    "Дата перехода в in_progress": "2024-04-01 09:00:00",
                    "Issue key": "AI-NEXT-QUARTER",
                    "scenario": "AI",
                },
            ],
        )

        payload = _build_payload(path)
        first_quarter = _quarter(payload, "2024-Q1")
        ai = _category(first_quarter["scenarios"], "AI")
        dashboard = _category(
            first_quarter["scenarios"], "dashboard_improvements"
        )

        self.assertEqual(ai["continuous25thHours"], 2.11)
        self.assertEqual(ai["medianCycleTimeHours"], 24.5)
        self.assertEqual(ai["cycleTimeSampleCount"], 2)
        self.assertEqual(dashboard["continuous25thHours"], 1.86)
        self.assertEqual(dashboard["medianCycleTimeHours"], 48)
        self.assertEqual(dashboard["cycleTimeSampleCount"], 1)
        for scenario in first_quarter["scenarios"]:
            self.assertIn("continuous25thHours", scenario)
            self.assertIn("medianCycleTimeHours", scenario)
            self.assertIn("cycleTimeSampleCount", scenario)
            self.assertIn("cycleTimeHours", scenario)

    def test_quarter_scenario_cycle_time_share_uses_valid_ttm_denominator(self) -> None:
        path = Path(self.temporary_directory.name) / "scenario_cycle_time_share.xlsx"
        common = {
            "team": "СберЧаевые",
            "direction": "Аналитика",
            "Status": "Done",
        }
        _write_minimal_xlsx(
            path,
            [
                {
                    **common,
                    "Created": "2024-01-01 09:00:00",
                    "Resolved": "2024-01-02 12:00:00",
                    "Дата перехода в in_progress": "2024-01-01 12:00:00",
                    "Issue key": "AI-24-HOURS",
                    "scenario": "AI",
                },
                {
                    **common,
                    "Created": "2024-01-02 09:00:00",
                    "Resolved": "2024-01-20 09:00:00",
                    "Дата перехода в in_progress": "",
                    "Issue key": "AI-MISSING-TTM",
                    "scenario": "AI",
                },
                {
                    **common,
                    "Created": "2024-03-31 09:00:00",
                    "Resolved": "2024-04-03 12:00:00",
                    "Дата перехода в in_progress": "2024-03-31 12:00:00",
                    "Issue key": "DASHBOARD-72-HOURS",
                    "scenario": "dashboard_improvements",
                },
            ],
        )

        first_quarter = _quarter(_build_payload(path), "2024-Q1")
        ai = _category(first_quarter["scenarios"], "AI")
        dashboard = _category(
            first_quarter["scenarios"], "dashboard_improvements"
        )

        self.assertEqual(ai["cycleTimeSampleCount"], 1)
        self.assertEqual(ai["medianCycleTimeHours"], 24)
        self.assertEqual(ai["cycleTimeShare"], 25)
        self.assertEqual(dashboard["cycleTimeSampleCount"], 1)
        self.assertEqual(dashboard["medianCycleTimeHours"], 72)
        self.assertEqual(dashboard["cycleTimeShare"], 75)
        self.assertEqual(
            sum(scenario["cycleTimeShare"] for scenario in first_quarter["scenarios"]),
            100,
        )
        for scenario in first_quarter["scenarios"]:
            self.assertIn("cycleTimeShare", scenario)

    def test_missing_issue_key_is_excluded_before_dates_are_parsed(self) -> None:
        path = Path(self.temporary_directory.name) / "missing_key_invalid_dates.xlsx"
        _write_minimal_xlsx(
            path,
            [
                {
                    "team": "СберЧаевые",
                    "Created": "not-a-date",
                    "Resolved": "2099-12-31",
                    "Status": "In Progress",
                    "Issue key": "",
                    "direction": "Поддержка",
                    "scenario": "AI",
                },
                {
                    "team": "СберЧаевые",
                    "Created": "2024-01-01",
                    "Resolved": "2024-01-02",
                    "Status": "Done",
                    "Issue key": "VALID-1",
                    "direction": "Аналитика",
                    "scenario": "AI",
                },
            ],
        )

        payload = _build_payload(path)

        self.assertEqual(payload["meta"]["asOf"], "2024-01-02")
        self.assertEqual(payload["meta"]["totalTickets"], 2)
        self.assertEqual(payload["meta"]["includedTickets"], 1)
        self.assertEqual(payload["meta"]["excludedMissingIssueKey"], 1)

    def test_sbertrack_headers_and_ticket_key_fallback_are_canonicalized(self) -> None:
        path = Path(self.temporary_directory.name) / "sbertrack_headers.xlsx"
        _write_minimal_xlsx(
            path,
            [
                {
                    "product": "Объект Авто",
                    "Дата создания": "2024-01-01 09:00:00",
                    "Дата ухода в done/resolved": "2024-01-03 10:00:00",
                    "Тикет": "AUTO-1",
                    "issuekey": "",
                    "direction": "Аналитика",
                    "scenario": "metrics_calculation",
                },
                {
                    "product": "Объект Авто",
                    "Дата создания": "2024-01-02 09:00:00",
                    "Дата ухода в done/resolved": "",
                    "Тикет": "AUTO-2",
                    "issuekey": "AUTO-2",
                    "direction": "Поддержка",
                    "scenario": "dashboard_improvements",
                },
            ],
        )

        payload = _build_payload(path)

        self.assertEqual(payload["meta"]["includedTickets"], 2)
        self.assertEqual(payload["meta"]["excludedMissingIssueKey"], 0)
        self.assertEqual(payload["teams"][0]["label"], "Объект Авто")
        self.assertEqual(_month(payload, "2024-01")["createdResolvedCount"], 1)

    def test_open_cancelled_aliases_and_public_payload_safety(self) -> None:
        payload = _build_payload(self.ticket_workbook)

        self.assertEqual(payload["meta"]["asOf"], "2024-03-31")
        self.assertEqual(payload["meta"]["totalTickets"], 3)
        self.assertEqual(payload["meta"]["includedTickets"], 2)
        self.assertEqual(payload["meta"]["excludedCancelled"], 1)

        canonical = _category(payload["scenarios"], "metrics_calculation")
        self.assertEqual(canonical["label"], "Расчет метрик")
        self.assertEqual(canonical["totalCount"], 2)

        serialized = json.dumps(payload, ensure_ascii=False)
        for removed_ttm_field in (
            "totalTtmDays",
            "ttmDays",
            "ttmShare",
            "medianTtmDays",
            "p75TtmDays",
            "discoveryTtmDays",
            "discoveryTtmShare",
        ):
            self.assertNotIn(removed_ttm_field, serialized)
        for private_value in (
            "SECRET-1",
            "SECRET-2",
            "SECRET-CANCELLED",
            "Секретный клиент",
            "Иван Иванов",
            "ivan@example.test",
            "Мария Петрова",
            "maria@example.test",
        ):
            self.assertNotIn(private_value, serialized)
        self.assertNotIn("must_not_appear", serialized)

    def test_exposes_extensible_team_contract_with_legacy_fields(self) -> None:
        payload = _build_payload(self.ticket_workbook)

        self.assertEqual(payload["meta"]["teamCount"], 1)
        self.assertEqual(payload["meta"]["teamKey"], "sberchai")
        self.assertEqual(payload["meta"]["teamLabel"], "СберЧаевые")
        self.assertEqual(len(payload["teams"]), 1)

        team = payload["teams"][0]
        self.assertEqual(team["key"], "sberchai")
        self.assertEqual(team["label"], "СберЧаевые")
        self.assertEqual(team["meta"]["teamKey"], "sberchai")
        self.assertEqual(team["meta"]["excludedMissingIssueKey"], 0)
        self.assertEqual(team["meta"]["terminalWithoutResolved"], 0)
        for field in ("months", "quarters", "directions", "scenarios"):
            self.assertEqual(team[field], payload[field])

        serialized = json.dumps(team, ensure_ascii=False)
        for private_value in (
            "SECRET-1",
            "Секретный клиент",
            "Иван Иванов",
            "ivan@example.test",
        ):
            self.assertNotIn(private_value, serialized)

    def test_multi_team_aggregates_are_isolated_and_keep_primary_compatibility(self) -> None:
        payload = _build_payload(
            _multi_team_workbook(Path(self.temporary_directory.name))
        )

        self.assertEqual(payload["meta"]["teamCount"], 2)
        self.assertEqual(payload["meta"]["teamKey"], "sberchai")
        self.assertEqual(payload["meta"]["includedTickets"], 1)
        self.assertEqual(
            [team["key"] for team in payload["teams"]],
            ["sberchai", "obekt-avto"],
        )

        tips, object_auto = payload["teams"]
        self.assertEqual(tips["months"], payload["months"])
        self.assertEqual(tips["meta"]["totalTickets"], 1)
        self.assertEqual(tips["meta"]["includedTickets"], 1)

        object_meta = object_auto["meta"]
        self.assertEqual(object_meta["teamLabel"], "Объект Авто")
        self.assertEqual(object_meta["asOf"], "2024-02-04")
        self.assertEqual(object_meta["totalTickets"], 4)
        self.assertEqual(object_meta["includedTickets"], 2)
        self.assertEqual(object_meta["excludedCancelled"], 1)
        self.assertEqual(object_meta["excludedMissingIssueKey"], 1)
        self.assertEqual(object_meta["terminalWithoutResolved"], 1)
        self.assertEqual(
            object_meta["totalTickets"],
            object_meta["includedTickets"]
            + object_meta["excludedCancelled"]
            + object_meta["excludedMissingIssueKey"],
        )

        february = _month(object_auto, "2024-02")
        self.assertEqual(february["totalCount"], 2)
        social = _category(object_auto["scenarios"], "social_communications")
        self.assertEqual(social["label"], "Встречи, коммуникации")
        self.assertEqual(social["totalCount"], 1)
        self.assertEqual(_category(object_auto["scenarios"], "unknown")["totalCount"], 1)

    def test_requires_team_column(self) -> None:
        path = Path(self.temporary_directory.name) / "missing_team.xlsx"
        _write_minimal_xlsx(
            path,
            [
                {
                    "Created": "2024-01-01",
                    "Resolved": "2024-01-01",
                    "Status": "Done",
                    "Issue key": "NO-TEAM-1",
                    "direction": "Аналитика",
                    "scenario": "AI",
                }
            ],
        )

        with self.assertRaisesRegex(ValueError, "team"):
            _build_payload(path)

    def test_quarter_aggregates_keep_flow_and_use_created_cohort_for_structure(self) -> None:
        payload = _build_payload(_quarter_workbook(Path(self.temporary_directory.name)))
        first_quarter = _quarter(payload, "2024-Q1")
        second_quarter = _quarter(payload, "2024-Q2")

        self.assertEqual(first_quarter["start"], "2024-01-01")
        self.assertEqual(first_quarter["end"], "2024-03-31")
        self.assertEqual(first_quarter["dataThrough"], "2024-03-31")
        self.assertTrue(first_quarter["isComplete"])
        self.assertEqual(first_quarter["totalActive"], 6)
        self.assertEqual(first_quarter["createdCount"], 5)
        self.assertEqual(first_quarter["createdResolvedCount"], 4)
        self.assertEqual(first_quarter["createdOpenCount"], 1)
        self.assertEqual(first_quarter["resolvedCount"], 4)
        self.assertEqual(first_quarter["startBacklogCount"], 1)
        self.assertEqual(first_quarter["endBacklogCount"], 2)
        self.assertEqual(first_quarter["netFlow"], 1)
        self.assertEqual(first_quarter["throughputRate"], 80)
        self.assertEqual(
            sum(item["count"] for item in first_quarter["directions"]),
            first_quarter["createdCount"],
        )
        self.assertEqual(
            sum(item["count"] for item in first_quarter["scenarios"]),
            first_quarter["createdCount"],
        )
        self.assertEqual(
            _category(first_quarter["directions"], "Аналитика")["count"], 1
        )
        self.assertFalse(second_quarter["isComplete"])
        self.assertEqual(second_quarter["dataThrough"], "2024-04-15")
        self.assertEqual(second_quarter["createdCount"], 0)
        self.assertEqual(second_quarter["createdResolvedCount"], 0)
        self.assertEqual(second_quarter["createdOpenCount"], 0)
        self.assertEqual(second_quarter["resolvedCount"], 1)
        self.assertEqual(second_quarter["netFlow"], -1)
        self.assertIsNone(second_quarter["throughputRate"])
        self.assertEqual(sum(item["count"] for item in second_quarter["directions"]), 0)
        self.assertEqual(sum(item["share"] for item in second_quarter["directions"]), 0)
        self.assertEqual(sum(item["count"] for item in second_quarter["scenarios"]), 0)
        self.assertEqual(sum(item["share"] for item in second_quarter["scenarios"]), 0)
        self.assertEqual(second_quarter["discoveryCount"], 0)
        self.assertEqual(second_quarter["discoveryShare"], 0)
        self.assertEqual(second_quarter["automationShare"], 0)
        self.assertEqual(second_quarter["exportRoutineShare"], 0)
        for quarter in payload["quarters"]:
            self.assertEqual(
                quarter["createdResolvedCount"] + quarter["createdOpenCount"],
                quarter["createdCount"],
            )

    def test_monthly_kpi_aggregates_and_partial_month_cutoff(self) -> None:
        payload = _build_payload(_quarter_workbook(Path(self.temporary_directory.name)))

        january = _month(payload, "2024-01")
        february = _month(payload, "2024-02")
        march = _month(payload, "2024-03")
        april = _month(payload, "2024-04")

        self.assertEqual(january["dataThrough"], "2024-01-31")
        self.assertTrue(january["isComplete"])
        self.assertEqual(january["totalCount"], 3)
        self.assertEqual(january["createdCount"], 3)
        self.assertEqual(january["createdResolvedCount"], 3)
        self.assertEqual(january["createdOpenCount"], 0)
        self.assertEqual(january["resolvedCount"], 3)
        self.assertEqual(january["endBacklogCount"], 1)
        self.assertEqual(january["exportRoutineCount"], 2)
        self.assertEqual(january["exportRoutineShare"], 66.67)
        self.assertEqual(january["automationCount"], 0)
        self.assertEqual(january["automationBaseCount"], 3)
        self.assertEqual(january["automationShare"], 0)
        self.assertEqual(
            sum(item["count"] for item in january["directions"]),
            january["totalCount"],
        )
        self.assertEqual(
            sum(item["count"] for item in january["scenarios"]),
            january["totalCount"],
        )

        self.assertEqual(february["totalCount"], 1)
        self.assertEqual(february["createdCount"], 1)
        self.assertEqual(february["createdResolvedCount"], 1)
        self.assertEqual(february["createdOpenCount"], 0)
        self.assertEqual(february["resolvedCount"], 1)
        self.assertEqual(february["endBacklogCount"], 1)
        self.assertEqual(february["exportRoutineCount"], 1)
        self.assertEqual(february["exportRoutineShare"], 100)
        self.assertEqual(february["automationCount"], 1)
        self.assertEqual(february["automationBaseCount"], 1)
        self.assertEqual(february["automationShare"], 100)

        self.assertEqual(march["totalCount"], 1)
        self.assertEqual(march["createdCount"], 1)
        self.assertEqual(march["createdResolvedCount"], 0)
        self.assertEqual(march["createdOpenCount"], 1)
        self.assertEqual(march["resolvedCount"], 0)
        self.assertEqual(march["endBacklogCount"], 2)
        self.assertEqual(march["exportRoutineCount"], 0)
        self.assertEqual(march["exportRoutineShare"], 0)
        self.assertEqual(march["automationCount"], 0)
        self.assertEqual(march["automationBaseCount"], 1)
        self.assertEqual(march["automationShare"], 0)

        self.assertEqual(april["dataThrough"], "2024-04-15")
        self.assertFalse(april["isComplete"])
        self.assertEqual(april["totalCount"], 0)
        self.assertEqual(april["createdCount"], 0)
        self.assertEqual(april["createdResolvedCount"], 0)
        self.assertEqual(april["createdOpenCount"], 0)
        self.assertEqual(april["resolvedCount"], 1)
        self.assertEqual(april["endBacklogCount"], 1)
        self.assertEqual(april["exportRoutineCount"], 0)
        self.assertEqual(april["exportRoutineShare"], 0)
        self.assertEqual(april["automationCount"], 0)
        self.assertEqual(april["automationBaseCount"], 0)
        self.assertEqual(april["automationShare"], 0)

    def test_quarter_discovery_routine_automation_unknown_and_privacy(self) -> None:
        payload = _build_payload(_quarter_workbook(Path(self.temporary_directory.name)))
        quarter = _quarter(payload, "2024-Q1")

        self.assertEqual(quarter["discoveryCount"], 1)
        self.assertEqual(quarter["createdCount"], 5)
        self.assertEqual(quarter["discoveryShare"], 20)
        self.assertEqual(quarter["discoveryTarget"], 40)
        self.assertEqual(quarter["discoveryGap"], -20)
        self.assertFalse(quarter["discoveryConfirmed"])
        self.assertEqual(quarter["unknownCount"], 1)
        self.assertEqual(quarter["unknownShare"], 20)
        self.assertEqual(quarter["automationCount"], 1)
        self.assertEqual(quarter["automationBaseCount"], 5)
        self.assertEqual(quarter["automationShare"], 20)
        self.assertEqual(quarter["exportRoutineCount"], 3)
        self.assertEqual(quarter["exportRoutineShare"], 60)

        unknown = _category(quarter["scenarios"], "unknown")
        self.assertEqual(unknown["label"], "Невозможно разметить")
        self.assertEqual(unknown["count"], 1)

        serialized = json.dumps(payload, ensure_ascii=False)
        for private_value in (
            "PRIVATE-ACROSS",
            "PRIVATE-OPEN",
            "Секретная квартальная инициатива",
            "Пётр Секретов",
            "petr@example.test",
            "Скрытый Автор",
            "author@example.test",
            "private_customer_scenario",
            "Не должно попасть",
        ):
            self.assertNotIn(private_value, serialized)

    def test_discovery_goal_is_confirmed_at_exactly_forty_percent(self) -> None:
        payload = _build_payload(_discovery_goal_workbook(Path(self.temporary_directory.name)))
        quarter = _quarter(payload, "2024-Q1")

        self.assertEqual(quarter["discoveryCount"], 2)
        self.assertEqual(quarter["totalActive"], 5)
        self.assertEqual(quarter["createdCount"], 5)
        self.assertEqual(quarter["discoveryShare"], 40)
        self.assertEqual(quarter["discoveryGap"], 0)
        self.assertTrue(quarter["discoveryConfirmed"])

    def test_discovery_scenarios_break_down_only_discovery_tickets(self) -> None:
        payload = _build_payload(_discovery_goal_workbook(Path(self.temporary_directory.name)))
        quarter = _quarter(payload, "2024-Q1")

        self.assertEqual(
            quarter["discoveryScenarios"],
            [
                {
                    "key": "growth_factors_research",
                    "label": "Поиск точек роста",
                    "count": 2,
                    "share": 100,
                }
            ],
        )
        self.assertEqual(
            sum(int(category["count"]) for category in quarter["discoveryScenarios"]),
            quarter["discoveryCount"],
        )

    def test_discovery_scenarios_rank_by_count_and_drop_empty_scenarios(self) -> None:
        path = Path(self.temporary_directory.name) / "discovery_scenarios.xlsx"
        scenarios = [
            "metrics_calculation",
            "metrics_calculation",
            "metrics_calculation",
            "root_cause_analysis",
            "growth_factors_research",
        ]
        rows = [
            {
                "team": "СберЧаевые",
                "Created": f"2024-01-0{index + 1}",
                "Resolved": f"2024-01-0{index + 1}",
                "Status": "Done",
                "Issue key": f"DISCOVERY-{index + 1}",
                "direction": "Аналитика",
                "scenario": scenario,
            }
            for index, scenario in enumerate(scenarios)
        ]
        rows.append(
            {
                "team": "СберЧаевые",
                "Created": "2024-01-06",
                "Resolved": "2024-01-06",
                "Status": "Done",
                "Issue key": "OTHER-1",
                "direction": "Поддержка",
                "scenario": "presentations",
            }
        )
        _write_minimal_xlsx(path, rows)
        quarter = _quarter(_build_payload(path), "2024-Q1")

        self.assertEqual(quarter["discoveryCount"], 5)
        self.assertEqual(
            [category["key"] for category in quarter["discoveryScenarios"]],
            ["metrics_calculation", "root_cause_analysis", "growth_factors_research"],
        )
        self.assertEqual(
            [category["count"] for category in quarter["discoveryScenarios"]],
            [3, 1, 1],
        )
        self.assertEqual(quarter["discoveryScenarios"][0]["share"], 60)
        self.assertNotIn(
            "presentations",
            [category["key"] for category in quarter["discoveryScenarios"]],
        )

class AdditiveBacklogImportTest(unittest.TestCase):
    def test_missing_product_prefixes_use_confirmed_survey_spaces_without_overwriting_products_or_keys(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base, extra, second = root / 'base.xlsx', root / 'blank-products.xlsx', root / 'second.xlsx'
            common = {'team': 'Existing owner', 'Created': '2026-04-01', 'Resolved': '',
                      'Status': 'In Progress', 'direction': 'Аналитика', 'scenario': 'metrics_calculation', 'SP': 3}
            _write_minimal_xlsx(base, [
                {**common, 'Issue key': 'AMNS-1'},
                {**common, 'Issue key': 'BASE-2', 'scenario': 'dashboard_improvements'},
                {**common, 'Issue key': 'BASE-3', 'scenario': 'dashboard_improvements', 'direction': 'Исследования'},
            ])
            incoming = {'product': '', 'Created': '2026-07-10', 'Resolved': '', 'Status': 'Done',
                        'direction': 'Расчет метрик', 'scenario': 'metrics_calculation', 'story_points': 5}
            _write_minimal_xlsx(extra, [
                {**incoming, 'Issue key': 'AMNS-NEW'},
                {**incoming, 'Issue key': 'PRIME-NEW', 'direction': 'Доработки дешбордов', 'scenario': 'dashboard_improvements'},
                {**incoming, 'Issue key': 'PBDTNLSS-NEW', 'direction': 'Исследования'},
                {**incoming, 'Issue key': 'PBDTNLSS-UNKNOWN', 'direction': 'Невозможно разметить', 'scenario': 'Невозможно разметить'},
                {**incoming, 'Issue key': 'UNKNOWN-NEW', 'Created': 'unparseable'},
                {**incoming, 'Issue key': 'AMNS-EXPLICIT', 'product': 'Explicit owner'},
                {**incoming, 'Issue key': ' amns-1 ', 'product': 'Duplicate owner'},
                {**incoming, 'Issue key': ' amns-new '},
            ])
            _write_minimal_xlsx(second, [{**incoming, 'Issue key': 'PRIME-new', 'product': 'Late duplicate'}])
            sources = backlog.read_tickets(base, additional_inputs=[extra, second])
            tickets = {ticket.issue_key.strip().casefold(): (source, ticket) for source in sources for ticket in source.tickets}
            self.assertEqual(len(tickets), 8)
            self.assertEqual(tickets['amns-1'][0].label, 'Existing owner')
            self.assertEqual(tickets['amns-explicit'][0].label, 'Explicit owner')
            self.assertEqual(tickets['amns-new'][0].label, 'МВС, Пакет услуг СберПремьер')
            self.assertEqual(tickets['prime-new'][0].label, 'СберПрайм')
            self.assertEqual(tickets['pbdtnlss-new'][0].label, 'PB')
            self.assertEqual(tickets['pbdtnlss-unknown'][1].direction_key, 'Неизвестно')
            self.assertEqual(tickets['pbdtnlss-unknown'][1].scenario_key, 'unknown')
            self.assertNotIn('unknown-new', tickets)
            self.assertEqual(tickets['amns-new'][1].direction_key, 'Аналитика')
            self.assertEqual(tickets['prime-new'][1].direction_key, 'Доработки дешбордов', 'Ambiguous parents preserve the source direction')
            self.assertEqual(tickets['amns-explicit'][1].direction_key, 'Расчет метрик', 'Explicit-product source rows keep their original direction')
            self.assertIsNone(tickets['amns-new'][1].resolved, 'Done never invents a missing completion date')
            self.assertEqual(tickets['amns-new'][1].story_points, '5')
            rows, _, audit = backlog.read_ticket_sources(base, [extra, second])
            self.assertEqual(len(rows), 8)
            counts = audit['additionalSources'][0]
            self.assertEqual(counts['mappedMissingTeamByPrefix'], {'AMNS': 2, 'PRIME': 1, 'PBDTNLSS': 2})
            self.assertEqual(counts['unresolvedMissingTeamByPrefix'], {'UNKNOWN': 1})
            self.assertEqual(counts['skippedExistingIssueKeys'], 1)
            self.assertEqual(counts['skippedAdditionalDuplicateIssueKeys'], 1)
            self.assertEqual(counts['ambiguousDirectionRows'], 1)
            self.assertEqual(counts['unknownScenarioDirectionRows'], 1)
            self.assertEqual(counts['unknownScenarioOriginalDirections'], {'Невозможно разметить': 1})
            self.assertEqual(counts['directionNormalizationByScenario']['metrics_calculation']['direction'], 'Аналитика')
            self.assertEqual(counts['missingTeamMappingEvidence']['PRIME']['space'], 'PRIME')
            self.assertIn(':24', counts['missingTeamMappingEvidence']['PRIME']['source'])
            self.assertEqual(audit['additionalSources'][1]['skippedAdditionalDuplicateIssueKeys'], 1)

    def test_output_workbook_adds_only_new_physical_tickets_and_preserves_existing_team_snapshots(self):
        import hashlib
        root = Path(__file__).resolve().parent
        base, prior_extra, incoming = (root / name for name in
            ['sbertrack_all_full_history_to_export.xlsx', 'tickets_final.xlsx', 'output (1).xlsx'])
        before_hash = hashlib.sha256(incoming.read_bytes()).hexdigest()
        raw, _ = backlog.read_workbook_rows(incoming)
        self.assertEqual(len(raw), 2455)
        self.assertTrue(all(not row['team'] for row in raw))
        self.assertEqual(len({row['Issue key'].strip().casefold() for row in raw}), 2455)
        before = backlog.build_payload(base, additional_inputs=[prior_extra])
        after = backlog.build_payload(base, additional_inputs=[prior_extra, incoming])
        self.assertEqual(len(before['teams']), 11)
        self.assertEqual(len(after['teams']), 14)
        for team in before['teams']:
            self.assertEqual(next(item for item in after['teams'] if item['key'] == team['key']), team,
                             'Existing labels, counts, metadata and all historical snapshots remain exact')
        new = [team for team in after['teams'] if team['key'] not in {item['key'] for item in before['teams']}]
        self.assertEqual({team['label']: team['meta']['includedTickets'] for team in new},
                         {'МВС, Пакет услуг СберПремьер': 500, 'СберПрайм': 218, 'PB': 84})
        self.assertEqual(sum(team['meta']['includedTickets'] for team in after['teams'])
                         - sum(team['meta']['includedTickets'] for team in before['teams']), 802)
        self.assertEqual(sum(_quarter(team, '2026-Q3')['createdCount'] for team in new), 424)
        audit = after['meta']['importAudit']['additionalSources'][-1]
        self.assertEqual(audit['mappedMissingTeamByPrefix'], {'AMNS': 2010, 'PRIME': 275, 'PBDTNLSS': 170})
        self.assertEqual(audit['unresolvedMissingTeamRows'], 0)
        self.assertEqual(audit['skippedExistingIssueKeys'], 0)
        self.assertEqual(audit['skippedAdditionalDuplicateIssueKeys'], 0)
        self.assertEqual(audit['unknownScenarioDirectionRows'], 32)
        sources = backlog.read_tickets(base, additional_inputs=[prior_extra, incoming])
        keys = [ticket.issue_key.strip().casefold() for team in sources for ticket in team.tickets]
        self.assertEqual(len(keys), len(set(keys)), 'Shared source membership never duplicates physical tickets')
        for team in sources:
            if team.label in {'МВС, Пакет услуг СберПремьер', 'СберПрайм', 'PB'}:
                self.assertTrue(all(ticket.resolved is None for ticket in team.tickets), 'No completion date is inferred from terminal status')
        self.assertEqual(hashlib.sha256(incoming.read_bytes()).hexdigest(), before_hash)

    def test_mapped_blank_products_preserve_1904_dates_cutoff_and_frozen_q2(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base, extra = root / 'base.xlsx', root / '1904-extra.xlsx'
            _write_minimal_xlsx(base, [{'team': 'Existing owner', 'Created': '2026-04-01',
                'Resolved': '2026-04-02', 'Status': 'Done', 'Issue key': 'BASE-1',
                'direction': 'Аналитика', 'scenario': 'metrics_calculation', 'SP': 2}])
            serial = lambda value: str((date.fromisoformat(value) - date(1904, 1, 1)).days)
            common = {'product': '', 'Resolved': '', 'Status': 'Done', 'direction': 'Расчет метрик',
                      'scenario': 'metrics_calculation', 'story_points': 3, 'in_progress': ''}
            _write_minimal_xlsx(extra, [
                {**common, 'Issue key': 'PRIME-Q2', 'Created': serial('2026-05-01')},
                {**common, 'Issue key': 'AMNS-Q3', 'Created': serial('2026-09-30'), 'in_progress': serial('2026-10-01')},
                {**common, 'Issue key': 'PBDTNLSS-AFTER', 'Created': serial('2026-10-01')},
                {**common, 'Issue key': 'PRIME-BEFORE', 'Created': serial('2026-01-31')},
            ], date_1904=True)
            sources = backlog.read_tickets(base, additional_inputs=[extra])
            tickets = {ticket.issue_key: ticket for source in sources for ticket in source.tickets}
            self.assertEqual(set(tickets), {'base-1', 'prime-q2', 'amns-q3'})
            self.assertEqual(tickets['prime-q2'].created.isoformat(), '2026-05-01T00:00:00')
            self.assertEqual(tickets['amns-q3'].created.isoformat(), '2026-09-30T00:00:00')
            self.assertIsNone(tickets['amns-q3'].in_progress)
            self.assertIsNone(tickets['amns-q3'].resolved)
            historical = backlog.build_payload(base, history_end=date(2026, 6, 30))
            combined = backlog.build_payload(base, additional_inputs=[extra])
            for old in historical['teams']:
                current = next(team for team in combined['teams'] if team['key'] == old['key'])
                for kind in ('months', 'quarters'):
                    for snapshot in old[kind]:
                        self.assertEqual(next(item for item in current[kind] if item['key'] == snapshot['key']), snapshot)

    def test_survey_members_add_only_period_scoped_metadata_without_copying_tickets_or_history(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory) / 'base.xlsx'
            _write_minimal_xlsx(base, [
                {'team': team, 'Created': created, 'Resolved': resolved, 'Status': 'Done',
                 'Issue key': key, 'direction': 'Аналитика', 'scenario': 'metrics_calculation', 'SP': 3}
                for team, created, resolved, key in [
                    ('Объект Авто', '2026-04-10', '2026-04-12', 'AUTO-Q2'),
                    ('Объект Авто', '2026-07-10', '2026-07-12', 'AUTO-Q3'),
                    ('Личная защита Плюс', '2026-05-10', '2026-05-12', 'LIFE-Q2'),
                    ('Личная защита Плюс', '2026-08-10', '2026-08-12', 'LIFE-Q3'),
                ]
            ])
            with patch.dict(backlog.SHARED_TEAM_MEMBERS, {
                'Объект Авто': ('Объект Авто',), 'Личная защита Плюс': ('Личная защита Плюс',),
            }):
                before = backlog.build_payload(base)
            after = backlog.build_payload(base)
            self.assertEqual([(team['key'], team['label']) for team in after['teams']],
                             [(team['key'], team['label']) for team in before['teams']])
            self.assertEqual(len(after['teams']), 2)
            self.assertEqual(sum(team['meta']['includedTickets'] for team in after['teams']), 4)
            for team, old in zip(after['teams'], before['teams']):
                self.assertEqual(team['memberTeams'][0], old['label'])
                descriptor = team['memberTeams'][1]
                self.assertEqual(descriptor['period'], 'III кв. 2026')
                self.assertEqual(descriptor['type'], 'Продукт')
                self.assertEqual(descriptor['mappingEvidence']['current']['answer'], 'backlog')
                self.assertEqual(team['meta']['memberTeams'], team['memberTeams'])
                self.assertEqual(team['months'], old['months'])
                self.assertEqual(team['quarters'], old['quarters'])
                self.assertEqual({key: value for key, value in team['meta'].items() if key != 'memberTeams'},
                                 {key: value for key, value in old['meta'].items() if key != 'memberTeams'})
            self.assertEqual(backlog.SHARED_TEAM_MEMBERS['КАСКО, ОСАГО'], ('КАСКО', 'ОСАГО'))
            self.assertEqual(backlog.SHARED_TEAM_MEMBERS['Top Affluent'], ('Top Affluent', 'Пакет услуг СберПервый'))

    def test_headquarters_db_members_add_links_without_copying_shared_tickets_or_history(self):
        label = 'Переводы по РФ, Переводы подарков, SberPay Вжух, Оплата улыбкой'
        legacy = ('Переводы по РФ', 'Переводы подарков', 'SberPay Вжух', 'Оплата улыбкой')
        expected = {'Интернет-Эквайринг', 'SberPay Ecom', 'Платежи', 'SberPay NFC',
                    'Детская карта', 'Зарплатный продукт'}
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory) / 'base.xlsx'
            _write_minimal_xlsx(base, [
                {'team': label, 'Created': created, 'Resolved': resolved, 'Status': 'Done',
                 'Issue key': key, 'direction': direction, 'scenario': scenario, 'SP': 2}
                for created, resolved, key, direction, scenario in [
                    ('2026-04-10', '2026-04-12', 'DBB2DTANLC-OLD', 'Аналитика', 'metrics_calculation'),
                    ('2026-07-10', '2026-07-12', 'DBB2DTANLC-NEW1', 'Аналитика', 'metrics_calculation'),
                    ('2026-08-10', '2026-08-12', 'DBB2DTANLC-NEW2', 'Выгрузка', 'exports_to_excel'),
                ]
            ])
            with patch.dict(backlog.SHARED_TEAM_MEMBERS, {label: legacy}):
                before = backlog.build_payload(base)
            after = backlog.build_payload(base)
            self.assertEqual(len(after['teams']), 1, 'Six links must not create six copies of the ticket dataset')
            board, old = after['teams'][0], before['teams'][0]
            self.assertEqual(board['label'], label)
            self.assertEqual(board['key'], old['key'])
            self.assertEqual(board['memberTeams'][:4], list(legacy))
            added = board['memberTeams'][4:]
            self.assertEqual(len(added), 6)
            self.assertEqual({m['name'] for m in added}, expected)
            for member in added:
                self.assertEqual((member['unit'], member['type'], member['period']),
                                 ('DB', 'Продукт', 'III кв. 2026'))
                self.assertTrue(member.get('mappingEvidence'), 'User-authorized membership has recoverable provenance')
            salary = next(m for m in added if m['name'] == 'Зарплатный продукт')
            self.assertEqual(salary['cohort'], 'B2C')
            self.assertTrue(all('cohort' not in m for m in added if m is not salary))
            self.assertEqual(board['meta']['memberTeams'], board['memberTeams'])
            self.assertEqual(board['months'], old['months'])
            self.assertEqual(board['quarters'], old['quarters'])
            self.assertEqual(board['directions'], old['directions'])
            self.assertEqual(board['scenarios'], old['scenarios'])
            self.assertEqual({k: v for k, v in board['meta'].items() if k != 'memberTeams'},
                             {k: v for k, v in old['meta'].items() if k != 'memberTeams'})
            self.assertEqual(after['meta']['teamCount'], before['meta']['teamCount'])
            self.assertEqual(board['meta']['includedTickets'], 3)

    def test_additive_keys_existing_wins_lowercase_columns_russian_scenarios_and_quarter_bounds(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base, extra = root / 'base.xlsx', root / 'new.xlsx'
            second = root / 'second.xlsx'
            _write_minimal_xlsx(base, [
                {'team': 'Объект Авто', 'Created': '2026-02-01', 'Resolved': '2026-02-03', 'Status': 'Done', 'Issue key': ' EXISTING-1 ', 'direction': 'Аналитика', 'scenario': 'metrics_calculation', 'SP': 3},
                {'team': 'Объект Авто', 'Created': '2026-06-20', 'Resolved': '2026-07-20', 'Status': 'Done', 'Issue key': 'CROSS-QUARTER', 'direction': 'Аналитика', 'scenario': 'growth_factors_research', 'SP': 2},
            ])
            common = {'product': 'КАСКО, ОСАГО', 'created': '2026-07-01', 'resolved': '', 'status': 'Done', 'issuekey': 'NEW-1', 'direction': 'Аналитика', 'scenario': 'Расчет метрик', 'story_points': 5, 'in_progress': '2026-07-01'}
            _write_minimal_xlsx(extra, [
                {**common, 'issuekey': ' existing-1 ', 'status': 'Cancelled'},
                common,
                {**common, 'issuekey': ' new-1 ', 'created': '2026-08-01', 'status': 'Cancelled'},
                {**common, 'issuekey': 'BOUNDARY', 'created': '2026-09-30 23:59:59', 'resolved': '2026-10-02', 'in_progress': '2026-10-01', 'scenario': 'Доработки дашбордов'},
                {**common, 'issuekey': 'AFTER', 'created': '2026-10-01', 'status': 'In Progress'},
            ])
            _write_minimal_xlsx(second, [
                {**common, 'issuekey': ' NeW-1 ', 'status': 'Cancelled'},
                {**common, 'issuekey': 'PAYMENT-1', 'product': 'Переводы по РФ, Переводы подарков, SberPay Вжух, Оплата улыбкой', 'created': '2026-08-10', 'status': 'In Progress'},
            ])
            sources = backlog.read_tickets(base, additional_inputs=[extra, second])
            tickets = [ticket for source in sources for ticket in source.tickets]
            by_key = {ticket.issue_key.strip().casefold(): ticket for ticket in tickets}
            self.assertEqual(set(by_key), {'existing-1', 'cross-quarter', 'new-1', 'boundary', 'payment-1'})
            self.assertEqual(len(tickets), 5)
            self.assertEqual(by_key['existing-1'].created.isoformat(), '2026-02-01T00:00:00')
            self.assertEqual(by_key['existing-1'].resolved.isoformat(), '2026-02-03T00:00:00')
            self.assertFalse(by_key['existing-1'].cancelled)
            self.assertEqual(by_key['new-1'].story_points, '5')
            self.assertEqual(by_key['new-1'].scenario_key, 'metrics_calculation')
            self.assertEqual(by_key['boundary'].scenario_key, 'dashboard_improvements')
            self.assertIsNone(by_key['new-1'].resolved)
            self.assertTrue(by_key['new-1'].terminal_without_resolved)
            self.assertIsNone(by_key['boundary'].resolved)
            self.assertIsNone(by_key['boundary'].in_progress)
            self.assertFalse(by_key['boundary'].completed_by_status)
            self.assertEqual(by_key['new-1'].in_progress.isoformat(), '2026-07-01T00:00:00')
            payload = backlog.build_payload(base, additional_inputs=[extra, second])
            frozen = backlog.build_payload(base, history_end=date(2026, 6, 30))
            original_team = next(team for team in payload['teams'] if team['label'] == 'Объект Авто')
            for quarter in frozen['teams'][0]['quarters']:
                self.assertEqual(next(q for q in original_team['quarters'] if q['key'] == quarter['key']), quarter)
            shared = next(team for team in payload['teams'] if 'КАСКО' in team.get('memberTeams', []))
            self.assertEqual(set(shared['memberTeams']), {'КАСКО', 'ОСАГО'})
            self.assertEqual(_quarter(shared, '2026-Q3')['createdCount'], 2)
            self.assertEqual(sum(_quarter(team, '2026-Q3')['createdCount'] for team in payload['teams'] if any(q['key']=='2026-Q3' for q in team['quarters'])), 3)
            payments = next(team for team in payload['teams'] if 'Оплата улыбкой' in team.get('memberTeams', []))
            self.assertEqual(len(payments['memberTeams']), 10)
            self.assertEqual(_quarter(payments, '2026-Q3')['createdCount'], 1)
            self.assertEqual(payload['meta']['importAudit']['additionalSources'][1]['skippedAdditionalDuplicateIssueKeys'], 1)
            self.assertEqual(payload['meta']['importAudit']['additionalSources'][1]['acceptedRows'], 1)
            self.assertEqual(payload['meta']['importAudit']['additionalSources'][0]['acceptedRows'], 3)
            self.assertEqual(payload['meta']['importAudit']['additionalSources'][0]['skippedExistingIssueKeys'], 1)
            self.assertEqual(payload['meta']['importAudit']['additionalSources'][0]['skippedAdditionalDuplicateIssueKeys'], 1)

    def test_only_accepted_additional_nonterminal_invalid_resolved_is_unknown_and_retained(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base, extra = root / 'base.xlsx', root / 'extra.xlsx'
            common = {'team': 'Объект Авто', 'Created': '2026-07-10', 'Resolved': '2026-07-01', 'Status': 'To Do', 'Issue key': 'ADDITIONAL-BAD-DATE', 'direction': 'Аналитика', 'scenario': 'metrics_calculation', 'SP': 0}
            _write_minimal_xlsx(base, [{**common, 'Created': '2026-02-01', 'Resolved': '2026-02-02', 'Status': 'Done', 'Issue key': 'BASE'}])
            _write_minimal_xlsx(extra, [common])
            with self.assertRaisesRegex(ValueError, 'Resolved раньше Created'):
                backlog.read_tickets(extra)
            retained = next(t for team in backlog.read_tickets(base, additional_inputs=[extra]) for t in team.tickets if t.issue_key.casefold() == common['Issue key'].casefold())
            self.assertEqual(retained.created.isoformat(), '2026-07-10T00:00:00')
            self.assertIsNone(retained.resolved)
            self.assertFalse(retained.completed_by_status)
            self.assertFalse(retained.terminal_without_resolved)
            self.assertEqual(retained.story_points, '0')
            self.assertEqual(retained.direction_key, 'Аналитика')
            self.assertEqual(retained.scenario_key, 'metrics_calculation')
            payload = backlog.build_payload(base, additional_inputs=[extra])
            self.assertEqual(payload['meta']['importAudit']['additionalSources'][0]['invalidNonterminalResolvedDates'], 1)
            self.assertNotIn(common['Issue key'].casefold(), json.dumps(payload).casefold())
            quarter = _quarter(payload['teams'][0], '2026-Q3')
            self.assertEqual(quarter['createdCount'], 1)
            self.assertEqual(quarter['createdOpenCount'], 1)
            self.assertEqual(quarter['createdResolvedCount'], 0)
            self.assertEqual(quarter['resolvedCount'], 0)
            self.assertEqual(quarter['cycleTimeSampleCount'], 0)
            _write_minimal_xlsx(extra, [{**common, 'Status': 'Done'}])
            with self.assertRaisesRegex(ValueError, 'Resolved раньше Created'):
                backlog.read_tickets(base, additional_inputs=[extra])
            _write_minimal_xlsx(extra, [{**common, 'Resolved': 'invalid-date'}])
            with self.assertRaises(ValueError):
                backlog.read_tickets(base, additional_inputs=[extra])
            _write_minimal_xlsx(extra, [{**common, 'Issue key': 'base'}])
            existing = [t for team in backlog.read_tickets(base, additional_inputs=[extra]) for t in team.tickets]
            self.assertEqual(len(existing), 1)
            self.assertEqual(existing[0].resolved.isoformat(), '2026-02-02T00:00:00')
            _write_minimal_xlsx(base, [common])
            _write_minimal_xlsx(extra, [{**common, 'Issue key': 'GOOD', 'Resolved': ''}])
            with self.assertRaisesRegex(ValueError, 'Resolved раньше Created'):
                backlog.read_tickets(base, additional_inputs=[extra])

    def test_final_workbook_reconciles_existing_keys_and_keeps_frozen_historical_snapshots(self):
        import hashlib
        root = Path(__file__).resolve().parent
        base, extra = root / 'sbertrack_all_full_history_to_export.xlsx', root / 'tickets_final.xlsx'
        hashes = [hashlib.sha256(path.read_bytes()).hexdigest() for path in (base, extra)]
        base_rows, _ = backlog.read_workbook_rows(base)
        extra_rows, _ = backlog.read_workbook_rows(extra)
        keys = lambda rows: {row['Issue key'].strip().casefold() for row in rows if row['Issue key'].strip()}
        base_keys, extra_keys = keys(base_rows), keys(extra_rows)
        self.assertEqual(len(base_rows), 12890)
        self.assertEqual(len(base_keys), 12890)
        self.assertEqual(len(extra_rows), 3834)
        self.assertEqual(len(extra_keys), 3834)
        self.assertEqual(len(base_keys & extra_keys), 1073)
        self.assertEqual(len(extra_keys - base_keys), 2761)
        # Independent raw-workbook audit found 26 raw scenario labels. Every label
        # besides explicit unknown/ad-hoc labels must remain recognized.
        self.assertEqual(len({row['scenario'] for row in extra_rows}), 26)
        for row in extra_rows:
            key, _ = backlog._normalize_scenario(row['scenario'])
            self.assertEqual(key == 'unknown', row['scenario'] in {'Невозможно разметить', 'ad-hoc'})
        self.assertEqual(len({row['team'] for row in extra_rows}), 10)
        new_rows = [r for r in extra_rows if r['Issue key'].strip().casefold() not in base_keys]
        self.assertEqual(len(new_rows), 2761)
        month_counts = {}
        for row in new_rows:
            month = backlog.parse_datetime(row['Created']).strftime('%Y-%m')
            month_counts[month] = month_counts.get(month, 0) + 1
        self.assertEqual(month_counts, {'2026-04':112,'2026-05':91,'2026-06':70,'2026-07':389,'2026-08':680,'2026-09':1071,'2026-10':348})
        _, dates_1904 = backlog.read_workbook_rows(extra)
        expected_new = {r['Issue key'].strip().casefold(): r for r in new_rows if backlog.parse_datetime(r['Created'], dates_1904).date() <= date(2026, 9, 30) and r['Status'].strip().casefold() not in backlog.CANCELLED_STATUSES}
        self.assertEqual(len(expected_new), 2334)
        sources = backlog.read_tickets(base, additional_inputs=[extra])
        actual_new = {t.issue_key.strip().casefold(): t for team in sources for t in team.tickets if t.issue_key.strip().casefold() not in base_keys}
        self.assertEqual(set(actual_new), set(expected_new))
        invalid_resolved = {key for key, row in expected_new.items() if row['Resolved'] and backlog.parse_datetime(row['Resolved'], dates_1904) < backlog.parse_datetime(row['Created'], dates_1904)}
        self.assertEqual(invalid_resolved, {'sid-79279', 'sid-81821'})
        self.assertEqual(sum(ticket.resolved is not None for ticket in actual_new.values()), 12)
        for key, row in expected_new.items():
            ticket = actual_new[key]
            self.assertEqual(ticket.created, backlog.parse_datetime(row['Created'], dates_1904))
            self.assertEqual(ticket.story_points, row['SP'])
            if not row['Resolved']:
                self.assertIsNone(ticket.resolved, 'Current status must never invent a missing completion timestamp')
            else:
                raw_resolved = backlog.parse_datetime(row['Resolved'], dates_1904)
                raw_created = backlog.parse_datetime(row['Created'], dates_1904)
                if raw_resolved < raw_created and row['Status'].strip().casefold() not in backlog.TERMINAL_STATUSES:
                    self.assertIsNone(ticket.resolved, 'Only an invalid nonterminal additional timestamp becomes unknown')
                else:
                    self.assertEqual(ticket.resolved, raw_resolved)
            if not row['Дата перехода в in_progress']:
                self.assertIsNone(ticket.in_progress)
        old = backlog.build_payload(base, history_end=date(2026, 6, 30))
        combined = backlog.build_payload(base, additional_inputs=[extra])
        full_base = backlog.build_payload(base)
        self.assertEqual(sum(t['meta']['includedTickets'] for t in combined['teams'])-sum(t['meta']['includedTickets'] for t in full_base['teams']), 2334)
        self.assertEqual(sum(t['meta']['terminalWithoutResolved'] for t in combined['teams'])-sum(t['meta']['terminalWithoutResolved'] for t in full_base['teams']), 816)
        self.assertEqual(sum(q['createdCount'] for t in combined['teams'] for q in t['quarters'] if q['key']=='2026-Q3'), 3186)
        audit = combined['meta']['importAudit']['additionalSources'][0]
        self.assertEqual(audit['inputRows'], 3834)
        self.assertEqual(audit['acceptedRows'], 2761)
        self.assertEqual(audit['skippedExistingIssueKeys'], 1073)
        self.assertEqual(audit['skippedAdditionalDuplicateIssueKeys'], 0)
        self.assertEqual(audit['invalidNonterminalResolvedDates'], 2)
        for key in invalid_resolved:
            self.assertNotIn(key, json.dumps(combined).casefold(), 'Detailed anomaly keys must stay outside the public aggregate')
        for team in old['teams']:
            merged = next(t for t in combined['teams'] if t['key'] == team['key'])
            for kind in ('months', 'quarters'):
                for snapshot in team[kind]:
                    self.assertEqual(next(s for s in merged[kind] if s['key'] == snapshot['key']), snapshot)
        before = json.loads((root / 'tests/fixtures/ddi/backlog-final-refresh-2026-10-29/backlog-before.json').read_text())
        self.assertEqual(len(combined['teams']), 11)
        self.assertEqual(sum(len(t['memberTeams']) for t in combined['teams']), 24)
        for team in before['teams']:
            refreshed = next(t for t in combined['teams'] if t['key'] == team['key'])
            self.assertEqual(refreshed['memberTeams'][:len(team['memberTeams'])], team['memberTeams'],
                             'Existing memberships retain their values and order; new survey members are appended')
            for kind in ('months','quarters'):
                for snapshot in team[kind]:
                    if snapshot['key'] <= ('2026-06' if kind == 'months' else '2026-Q2'):
                        self.assertEqual(next(s for s in refreshed[kind] if s['key']==snapshot['key']), snapshot)
        self.assertTrue(any(d['key']=='Неизвестно' and d['count']>0 for t in combined['teams'] for q in t['quarters'] if q['key']=='2026-Q3' for d in q['directions']), 'Unknown directions remain in the source denominator')
        self.assertEqual([hashlib.sha256(path.read_bytes()).hexdigest() for path in (base, extra)], hashes)


if __name__ == "__main__":
    unittest.main()
