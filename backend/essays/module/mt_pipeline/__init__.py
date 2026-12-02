"""Microtubule well-recording analysis pipeline.

Measurement layer that sits on top of the bundled ``microtubule`` segmentation
model: it reads ND2 well recordings, segments microtubules on the IRM channel,
measures the solution concentration, the number/length of microtubules and the
on-MT vs background intensity of every measured channel, and writes a results
table per channel plus QC overlays.
"""
from .layout import (ChannelHeader, FileHeader, read_acquisition_time, read_header,
                     read_headers, resolve, headless_plan)
from .nd2_io import (ChannelFocus, FocusQuality, Position, Readout, WellSource,
                     build_wells, iter_positions, find_nd2_files, judge_focus,
                     judge_focus_many)
from .measure import measure_frame
from .notices import NOTICE_CODES, Notice, json_line, notice_line
from .report import (CsvWriter, FailureLog, FocusLog, cell, focus_result_cells,
                     save_overlay, save_annotation_json, COLUMNS,
                     FAILURE_COLUMNS, FOCUS_COLUMNS)

__all__ = [
    "ChannelHeader", "FileHeader", "read_header", "read_headers", "resolve", "headless_plan",
    "ChannelFocus", "FocusQuality", "Position", "Readout", "WellSource", "build_wells",
    "iter_positions", "find_nd2_files", "judge_focus", "judge_focus_many",
    "read_acquisition_time",
    "measure_frame",
    "NOTICE_CODES", "Notice", "json_line", "notice_line",
    "CsvWriter", "FailureLog", "FocusLog", "cell", "focus_result_cells",
    "save_overlay", "save_annotation_json",
    "COLUMNS", "FAILURE_COLUMNS", "FOCUS_COLUMNS",
]
