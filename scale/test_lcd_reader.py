"""The kitchen scale's reader, on real pictures from its webcam.   python -m pytest scale/test_lcd_reader.py"""
from pathlib import Path

import cv2
import numpy as np

import lcd_reader as lcd

HERE, D = Path(__file__).parent / "samples", lcd.Digits()


def best(img):
    return max((r for r, _, _ in lcd.look(img, D)), key=lambda r: r.confidence, default=lcd.Reading())


def test_reads_the_whole_display():
    r = best(cv2.imread(str(HERE / "212.jpg")))
    assert r.text == "212" and r.confidence > .9


def test_never_reads_a_number_that_is_cut_off():
    assert not best(cv2.imread(str(HERE / "cut_off.jpg"))).confidence


def test_a_blank_display_is_not_zero():
    r, why = D.read(np.pad(np.full((88, 240), 130, np.uint8), ((12, 12), (8, 8)), constant_values=20))
    assert r.value is None and "blank" in why


def test_a_label_is_not_the_display():
    img = cv2.imread(str(HERE / "212.jpg"))
    q = np.float32([[120, 385], [560, 372], [575, 470], [110, 476]])      # the CAPACITY print, white all round
    assert not D.read(lcd.straighten(img, q))[0].confidence
