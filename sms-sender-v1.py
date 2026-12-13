# -*- coding: utf-8 -*-
"""
SMS Sender for Neterbit NWR-940X modem (panel at 192.168.1.1)
-------------------------------------------------------------
- Put recipient numbers in  numbers.txt  (one per line, e.g. 09123456789)
- Put the message text in   message.txt
- Run:  python sms-sender-v1.py
- The script asks for the modem panel password (it is NOT stored anywhere).
- Messages are sent one by one with a pause between them.
- Every result is written to sent_log.csv ; numbers already in the log
  are skipped on the next run, so you can stop and resume safely.
"""

import base64
import csv
import getpass
import os
import random
import sys
import time
import urllib.parse
import urllib.request
import http.cookiejar
from datetime import datetime

# ---------------- settings ----------------
MODEM = "http://192.168.1.1"
DELAY_SECONDS = 60      # pause between two messages
DAILY_CAP = 80          # maximum messages in one run
TZ_STR = "+3.5"         # Tehran offset, as the panel writes it
# ------------------------------------------

BASE = os.path.dirname(os.path.abspath(__file__))
NUMBERS_FILE = os.path.join(BASE, "numbers.txt")
MESSAGE_FILE = os.path.join(BASE, "message.txt")
LOG_FILE = os.path.join(BASE, "sent_log.csv")

GSM7_BASIC = set(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./"
    "0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿"
    "abcdefghijklmnopqrstuvwxyzäöñüà"
)


def hex_utf16be(text):
    return text.encode("utf-16-be").hex().upper()


def encode_type_for(text):
    return "GSM7_default" if all(c in GSM7_BASIC for c in text) else "UNICODE"


def normalize_number(raw):
    n = raw.strip().replace(" ", "").replace("-", "")
    if n.startswith("+98"):
        n = "0" + n[3:]
    elif n.startswith("98") and len(n) == 12:
        n = "0" + n[2:]
    return n


def valid_number(n):
    return len(n) == 11 and n.startswith("09") and n.isdigit()


class Modem:
    def __init__(self):
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.cj)
        )

    def _headers(self):
        return {
            "Referer": MODEM + "/index.html",
            "X-Requested-With": "XMLHttpRequest",
        }

    def post(self, data):
        body = urllib.parse.urlencode(data).encode()
        req = urllib.request.Request(
            MODEM + "/reqproc/proc_post", data=body, headers=self._headers()
        )
        with self.opener.open(req, timeout=30) as r:
            return r.read().decode("utf-8", "replace")

    def get(self, params):
        url = MODEM + "/reqproc/proc_get?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers=self._headers())
        with self.opener.open(req, timeout=30) as r:
            return r.read().decode("utf-8", "replace")

    def login(self, password):
        resp = self.post(
            {
                "goformId": "LOGIN",
                "password": base64.b64encode(password.encode()).decode(),
            }
        )
        # verify the session really opened
        check = self.get({"cmd": "sms_capacity_info", "_": str(int(time.time() * 1000))})
        if "sms" not in check.lower():
            raise RuntimeError("Login did not open a session. Modem replied: " + check[:200])
        return resp

    def send_sms(self, number, text):
        sms_time = datetime.now().strftime("%y;%m;%d;%H;%M;%S") + ";" + TZ_STR
        return self.post(
            {
                "goformId": "SEND_SMS",
                "notCallback": "true",
                "Number": number,
                "sms_time": sms_time,
                "MessageBody": hex_utf16be(text),
                "ID": "-1",
                "encode_type": encode_type_for(text),
            }
        )

    def wait_status(self, tries=8):
        """Poll the send status like the panel does. Returns raw last reply."""
        last = ""
        for _ in range(tries):
            time.sleep(2)
            last = self.get(
                {
                    "cmd": "sms_cmd_status_info",
                    "sms_cmd": "4",
                    "_": str(int(time.time() * 1000)),
                }
            )
            low = last.lower()
            if "success" in low or '"ok"' in low:
                return "success", last
            if "fail" in low or "error" in low:
                return "fail", last
        return "unknown", last


def load_done():
    done = set()
    if os.path.exists(LOG_FILE):
        with open(LOG_FILE, newline="", encoding="utf-8") as f:
            for row in csv.reader(f):
                if len(row) >= 2:
                    done.add(row[1])
    return done


def append_log(number, result, raw=""):
    new_file = not os.path.exists(LOG_FILE)
    with open(LOG_FILE, "a", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        if new_file:
            w.writerow(["time", "number", "result", "raw"])
        w.writerow(
            [datetime.now().strftime("%Y-%m-%d %H:%M:%S"), number, result, raw[:120]]
        )


def main():
    for path, sample in (
        (NUMBERS_FILE, "09123456789\n"),
        (MESSAGE_FILE, "سلام، این یک پیام تستی است.\n"),
    ):
        if not os.path.exists(path):
            with open(path, "w", encoding="utf-8") as f:
                f.write(sample)
            print("Created sample file:", path)

    with open(NUMBERS_FILE, encoding="utf-8") as f:
        numbers = [normalize_number(x) for x in f if x.strip()]
    with open(MESSAGE_FILE, encoding="utf-8") as f:
        message = f.read().rstrip("\n")

    bad = [n for n in numbers if not valid_number(n)]
    if bad:
        print("These numbers look wrong and will be skipped:", bad)
    numbers = [n for n in numbers if valid_number(n)]

    done = load_done()
    todo = [n for n in numbers if n not in done][:DAILY_CAP]
    print(f"Numbers total: {len(numbers)} | already sent: {len(numbers) - len(todo)} | to send now: {len(todo)}")
    print("Message:", message[:60])
    if not todo:
        print("Nothing to send.")
        return

    password = getpass.getpass("Modem panel password: ")
    modem = Modem()
    print("Logging in ...")
    modem.login(password)
    print("Login OK. Sending starts (Ctrl+C to stop safely).")

    for i, num in enumerate(todo, 1):
        try:
            modem.send_sms(num, message)
            result, raw = modem.wait_status()
        except Exception as e:
            result, raw = "error", str(e)
        append_log(num, result, raw)
        print(f"[{i}/{len(todo)}] {num} -> {result}")
        if result == "error":
            print("Stopping because of an error. Raw:", raw[:200])
            break
        if i < len(todo):
            time.sleep(DELAY_SECONDS + random.randint(0, 10))

    print("Done. Details in sent_log.csv")


if __name__ == "__main__":
    main()
