"""Bounded Excel input shared by catalogue and inventory import workflows."""

import posixpath
import re
from io import BytesIO
from struct import error as StructError
from types import SimpleNamespace
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

import xlrd
from fastapi import HTTPException
from xlrd.compdoc import CompDocError
from xlrd.formatting import FDT, is_date_format_string, std_format_code_types

MAX_IMPORT_BYTES = 5 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 12 * 1024 * 1024
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


async def read_upload(request):
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > MAX_IMPORT_BYTES:
            raise HTTPException(422, "Upload a workbook no larger than 5 MB")
        payload.extend(chunk)
    return bytes(payload)


def workbook_table(payload, max_rows=1000, max_columns=64, *, sheet_name=None, with_row_numbers=False, with_cell_types=False):
    with_row_numbers = with_row_numbers or with_cell_types
    if not payload or len(payload) > MAX_IMPORT_BYTES:
        raise HTTPException(422, "Upload an .xlsx or .xls workbook no larger than 5 MB")
    if payload.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        book = None
        try:
            book = xlrd.open_workbook(file_contents=payload, on_demand=True, ragged_rows=True)
            sheet = book.sheet_by_name(sheet_name) if sheet_name is not None else book.sheet_by_index(0)
            if sheet.nrows > max_rows + 1 or sheet.ncols > max_columns:
                raise HTTPException(
                    422, f"Workbook supports at most {max_rows} rows and {max_columns} columns"
                )
            rows = []
            types = []
            for cells in sheet.get_rows():
                row = []
                row_types = []
                for cell in cells:
                    if cell.ctype == xlrd.XL_CELL_ERROR and not with_cell_types:
                        raise HTTPException(422, "Correct workbook error cells before importing")
                    row_types.append({xlrd.XL_CELL_NUMBER: 'number', xlrd.XL_CELL_DATE: 'date', xlrd.XL_CELL_BOOLEAN: 'boolean', xlrd.XL_CELL_ERROR: 'error'}.get(cell.ctype, 'text'))
                    value = cell.value
                    if with_row_numbers and cell.ctype == xlrd.XL_CELL_BOOLEAN:
                        value = "TRUE" if value else "FALSE"
                    elif cell.ctype == xlrd.XL_CELL_DATE:
                        if with_row_numbers and (value < 0 or (not book.datemode and 60 <= value < 61)):
                            raise ValueError("Invalid Excel date")
                        value = xlrd.xldate_as_datetime(value, book.datemode).isoformat()
                    elif isinstance(value, float) and value.is_integer():
                        value = int(value)
                    row.append(str(value).strip())
                rows.append(row)
                types.append(row_types)
            if not rows:
                raise HTTPException(422, "The first worksheet is empty")
            if with_cell_types:
                return [(index, values, kinds) for index, (values, kinds) in enumerate(zip(rows, types), 1)]
            return list(enumerate(rows, 1)) if with_row_numbers else rows
        except (xlrd.XLRDError, CompDocError, StructError, EOFError, IndexError, ValueError, UnicodeError):
            raise HTTPException(422, "Upload a valid, unencrypted .xls workbook") from None
        finally:
            if book:
                book.release_resources()
    if not payload.startswith(b"PK"):
        raise HTTPException(422, "Upload a valid .xlsx or .xls workbook")
    try:
        with ZipFile(BytesIO(payload)) as archive:
            files = archive.infolist()
            if len(files) > 200 or sum(item.file_size for item in files) > MAX_UNCOMPRESSED_BYTES:
                raise HTTPException(422, "Workbook is too large to import safely")
            names = {item.filename for item in files}
            if any(name.lower().endswith("vbaproject.bin") for name in names):
                raise HTTPException(422, "Macro-enabled .xlsx workbooks cannot be imported")
            requested_sheet = sheet_name
            sheet_name = "xl/worksheets/sheet1.xml"
            datemode = 0
            if {"xl/workbook.xml", "xl/_rels/workbook.xml.rels"} <= names:
                workbook = ET.fromstring(archive.read("xl/workbook.xml"))
                properties = workbook.find(NS + "workbookPr")
                datemode = int(properties is not None and properties.get("date1904") in ["1", "true"])
                first = next(
                    (
                        item
                        for item in workbook.findall(".//" + NS + "sheet")
                        if requested_sheet is None or item.get("name") == requested_sheet
                    ),
                    None,
                )
                if first is None:
                    raise HTTPException(
                        422,
                        "Requested worksheet was not found"
                        if requested_sheet
                        else "Workbook has no worksheets",
                    )
                relation = first.get(
                    "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
                )
                links = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
                link = next((item for item in links if item.get("Id") == relation), None)
                if link is None or link.get("TargetMode") == "External":
                    raise HTTPException(422, "Workbook has no readable first worksheet")
                target = link.get("Target", "")
                sheet_name = posixpath.normpath(
                    target.lstrip("/") if target.startswith("/") else "xl/" + target
                )
                if not sheet_name.startswith("xl/worksheets/"):
                    raise HTTPException(422, "Invalid worksheet reference")
            elif requested_sheet is not None:
                raise HTTPException(422, "Workbook has no readable named worksheet metadata")
            shared = []
            date_styles = set()
            if "xl/styles.xml" in names:
                styles = ET.fromstring(archive.read("xl/styles.xml"))
                custom = {
                    int(item.get("numFmtId")): item.get("formatCode", "")
                    for item in styles.findall("./" + NS + "numFmts/" + NS + "numFmt")
                }
                for index, style in enumerate(styles.findall("./" + NS + "cellXfs/" + NS + "xf")):
                    format_id = int(style.get("numFmtId", "0"))
                    if (
                        format_id in custom
                        and is_date_format_string(SimpleNamespace(verbosity=0), custom[format_id])
                    ) or (format_id not in custom and std_format_code_types.get(format_id) == FDT):
                        date_styles.add(index)
            if "xl/sharedStrings.xml" in names:
                shared = [
                    "".join(item.itertext()).strip()
                    for item in ET.fromstring(archive.read("xl/sharedStrings.xml")).findall(NS + "si")
                ]
            root = ET.fromstring(archive.read(sheet_name))
            rows = []
            types = []
            row_numbers = []
            for xml_row in root.findall(".//" + NS + "row"):
                cells = {}
                cell_types = {}
                for cell in xml_row.findall(NS + "c"):
                    reference = cell.get("r", "")
                    if not re.fullmatch(r"[A-Za-z]{1,3}[1-9][0-9]{0,6}", reference):
                        raise HTTPException(422, "Workbook has an invalid cell reference")
                    column = 0
                    for letter in re.match(r"[A-Za-z]+", reference)[0].upper():
                        column = column * 26 + ord(letter) - 64
                    if column > max_columns:
                        raise HTTPException(422, f"Workbook supports at most {max_columns} columns")
                    kind = {'n': 'number', 's': 'text', 'inlineStr': 'text', 'str': 'text', 'b': 'boolean', 'e': 'error', 'd': 'date'}.get(cell.get('t', 'n'), 'text')
                    if cell.get("t") == "inlineStr":
                        value = "".join(cell.itertext()).strip()
                    else:
                        value = cell.findtext(NS + "v", default="").strip()
                        if cell.get("t") == "s":
                            position = int(value)
                            if not 0 <= position < len(shared):
                                raise ValueError("Invalid shared string")
                            value = shared[position]
                        elif with_row_numbers and cell.get("t") == "b":
                            value = "TRUE" if value == "1" else "FALSE"
                        elif cell.get("t") == "e" and not with_cell_types:
                            raise HTTPException(422, "Correct workbook error cells before importing")
                        elif value and cell.get("t", "n") == "n" and int(cell.get("s", "0")) in date_styles:
                            serial = float(value)
                            if serial < 0 or (not datemode and 60 <= serial < 61):
                                raise ValueError("Invalid Excel date")
                            value = xlrd.xldate_as_datetime(serial, datemode).isoformat()
                            kind = 'date'
                    cell_types[column - 1] = 'formula' if cell.find(NS + 'f') is not None else kind
                    cells[column - 1] = value
                if cells:
                    rows.append(cells)
                    types.append(cell_types)
                    if with_row_numbers:
                        first_cell = xml_row.find(NS + "c")
                        row_number = int(xml_row.get("r") or re.search(r"[0-9]+", first_cell.get("r"))[0])
                        if not 1 <= row_number <= 1048576 or row_number in row_numbers:
                            raise ValueError("Invalid or repeated worksheet row")
                        if any(
                            int(re.search(r"[0-9]+", cell.get("r"))[0]) != row_number
                            for cell in xml_row.findall(NS + "c")
                        ):
                            raise ValueError("Inconsistent worksheet row references")
                        row_numbers.append(row_number)
                    if len(rows) > max_rows + 1:
                        raise HTTPException(422, f"Workbook supports at most {max_rows} rows")
            if not rows:
                raise HTTPException(422, "The first worksheet is empty")
            width = max(max(row) for row in rows) + 1
            result = [[row.get(column, "") for column in range(width)] for row in rows]
            if with_cell_types:
                return [(number, values, [kinds.get(column, 'text') for column in range(width)]) for number, values, kinds in zip(row_numbers, result, types)]
            return list(zip(row_numbers, result)) if with_row_numbers else result
    except (
        BadZipFile,
        ET.ParseError,
        KeyError,
        ValueError,
        OverflowError,
        RuntimeError,
        NotImplementedError,
    ):
        raise HTTPException(422, "Upload a valid, unencrypted .xlsx workbook") from None


def workbook_details(payload):
    """Inspect bounded metadata without evaluating formulas or choosing an import sheet."""
    if not payload or len(payload) > MAX_IMPORT_BYTES:
        raise HTTPException(422, "Upload an .xlsx or .xls workbook no larger than 5 MB")
    if payload.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        book = None
        try:
            book = xlrd.open_workbook(file_contents=payload, on_demand=True)
            names, datemode = book.sheet_names(), book.datemode
        except (xlrd.XLRDError, CompDocError, StructError, EOFError, IndexError, ValueError, UnicodeError):
            raise HTTPException(422, "Upload a valid, unencrypted .xls workbook") from None
        finally:
            if book:
                book.release_resources()
    else:
        try:
            with ZipFile(BytesIO(payload)) as archive:
                files = archive.infolist()
                if len(files) > 200 or sum(item.file_size for item in files) > MAX_UNCOMPRESSED_BYTES:
                    raise HTTPException(422, "Workbook is too large to import safely")
                if any(item.filename.lower().endswith("vbaproject.bin") for item in files):
                    raise HTTPException(422, "Macro-enabled .xlsx workbooks cannot be imported")
                root = ET.fromstring(archive.read("xl/workbook.xml"))
                names = [item.get("name", "") for item in root.findall(".//" + NS + "sheet")]
                properties = root.find(NS + "workbookPr")
                datemode = int(properties is not None and properties.get("date1904") in ["1", "true"])
        except (BadZipFile, ET.ParseError, KeyError, ValueError, RuntimeError, NotImplementedError):
            raise HTTPException(422, "Upload a valid, unencrypted .xlsx workbook") from None
    if (
        not names
        or len(names) > 32
        or len(names) != len(set(names))
        or any(not name or len(name) > 31 for name in names)
    ):
        raise HTTPException(422, "Workbook supports 1–32 uniquely named worksheets")
    return {"sheets": names, "datemode": datemode}
