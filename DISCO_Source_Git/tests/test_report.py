"""What the command line writes: rounding, blocks, the final table and the help."""

import io
import re
import sys

import pytest
from astropy.io import fits
from conftest import make_synthetic_disk

from disco import cli
from disco.report import Report, duration, plus_minus


class Screen(io.StringIO):
    encoding = "utf-8"

    def isatty(self):
        return True


def test_value_and_error_have_the_same_decimals():
    assert plus_minus(257.2, 25.7) == "257 ± 26"
    assert plus_minus(66.44, 6.6) == "66.4 ± 6.6"
    assert plus_minus(0.20764, 0.00503) == "0.2076 ± 0.0050"
    assert plus_minus(106.4, None, ".3g") == "106"
    assert plus_minus(None, 1) == plus_minus(float("nan"), 1) == ""
    assert [duration(s) for s in (3, 68, 3720)] == ["3 s", "1 min 8 s", "1 h 2 min"]


def test_a_file_gets_plain_lines_and_a_terminal_wrapped_ones(monkeypatch):
    monkeypatch.setenv("COLUMNS", "70")
    text = "a warning with many words " * 6
    plain, screen = io.StringIO(), Screen()
    for stream in (plain, screen):
        report = Report(stream, env={})
        report.working("Reading")
        report.warning(text)
        report.row("Flux", "257 ± 26 mJy", note="noise 1.2 mJy")
        report.rest()
    assert "\033" not in plain.getvalue() and "Reading" not in plain.getvalue()
    assert plain.getvalue().splitlines()[1] == "  Flux             257 ± 26 mJy   noise 1.2 mJy"
    lines = [re.sub(r"\033\[[0-9;]*[mK]", "", line).split("\r")[-1] for line in screen.getvalue().split("\n")]
    assert len(lines) > 4 and max(map(len, lines)) <= 70


def test_letters_the_terminal_does_not_know_do_not_stop_the_run():
    raw = io.BytesIO()
    report = Report(io.TextIOWrapper(raw, encoding="ascii"), env={})
    report.heading("AS209")
    report.row("Flux", "257 ± 26 mJy")
    assert b"257 ? 26 mJy" in raw.getvalue() and b"----" in raw.getvalue()


def test_help_names_the_interface_and_every_option(capsys):
    parser = cli.build_parser()
    parser.print_help()
    text = capsys.readouterr().out
    assert "disco-start gui" in text and re.search(r"--kappa .* 2.3\n", text)
    assert max(map(len, text.splitlines())) <= 88
    for action in parser._actions:
        assert action.help and all(option in text for option in action.option_strings)
        for line in action.help.split("\n"):
            meaning, _, default = line.partition("\t")
            assert len(meaning) + bool(default) <= parser.MEANING


def test_flux_of_several_images_is_written_in_columns():
    out = io.StringIO()
    Report(out, env={}).per_image("Flux", [("Band_6", "45.8 ± 4.7 mJy", "a"), ("Band_10", "758 ± 128 mJy", "b")], True)
    first, second = out.getvalue().splitlines()
    assert first.index("45.8") == second.index("758") and "Flux" not in second


def test_a_run_ends_with_a_table_and_counts_what_failed(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(cli, "query_gaia_source", lambda *a: None)
    monkeypatch.setattr(cli, "load_model", lambda: None)
    monkeypatch.chdir(tmp_path)
    data, header = make_synthetic_disk()
    for name in ("one", "two"):
        fits.writeto(tmp_path / f"{name}.fits", data, header)
    (tmp_path / "broken.fits").write_text("no")
    monkeypatch.setattr(sys, "argv", ["disco-start", "--yes", "--csv", "on"])
    cli.main()
    printed = capsys.readouterr().out
    assert "DiscoNet is not available" in printed and "broken.fits could not be read" in printed
    assert re.search(r"\n  two .*±.*±", printed)
    assert "2 images measured, 1 with an error, in " in printed


@pytest.mark.parametrize("answer, done", (("", False), ("y", True)))
def test_it_shows_the_images_before_asking(tmp_path, monkeypatch, capsys, answer, done):
    seen = []
    monkeypatch.chdir(tmp_path)
    (tmp_path / "disk.fits").write_text("")
    monkeypatch.setattr(cli, "load_model", lambda: None)
    monkeypatch.setattr(cli, "run_pipeline", lambda *a: seen.append(a) or [])
    monkeypatch.setattr(sys.stdin, "isatty", lambda: True, raising=False)
    monkeypatch.setattr("builtins.input", lambda text: answer)
    monkeypatch.setattr(sys, "argv", ["disco-start"])
    cli.main()
    assert bool(seen) is done and "disk\n" in capsys.readouterr().out
