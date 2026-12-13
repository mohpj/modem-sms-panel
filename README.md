# Modem SMS Panel

**Bulk SMS panel for the Neterbit NWR-940X modem with a Samantel SIM — send personalised reminder messages to your own customers, straight from the modem's web panel, with no third-party SMS gateway in between.**

## Features (v3.1)

- Controlled, serial sending — messages go out one by one with a delay between them, so neither the SIM nor the modem gets overloaded
- Delivery verification against the modem's own message list, not just trust in the click
- Automatic cleanup of sent-message copies from the modem's limited (20-message) storage
- Safe resume after stopping: numbers that already received a message are never sent to twice
- No stored password: the modem panel password is never saved anywhere; you enter it yourself each time

## Two ways to use it

### 1. Browser bookmarklet (recommended)

1. Open `sms-panel-bookmark-v31.html` in your browser.
2. Drag the "📩 Modem SMS Panel" button onto your bookmarks bar.
3. Open the modem panel (`192.168.1.1`) and log in.
4. Click the bookmark — the sending panel opens on top of the modem page.
5. Enter the numbers and message text, then press "Start sending".

The console version of the same panel is `sms-panel-console-v31.js`, for those who prefer to run the code directly in the browser console (DevTools) on the modem panel page.

### 2. Python script

```bash
python sms-sender-v1.py
```

- Put the numbers in `numbers.txt` (one per line).
- Write the message text in `message.txt`.
- The script asks for the modem panel password at runtime; the password is **never stored anywhere**.
- Messages are sent one by one with a pause between them (default: 60 seconds, max 80 messages per run — adjustable at the top of the file).
- Every result is recorded in `sent_log.csv`, and recorded numbers are skipped on the next run, so you can stop mid-way and continue later.

## Safety and proper use

- This tool is built for messaging **your own customers** (reminders, order-ready notices, result notifications, …), not cold advertising to unknown numbers. For bulk marketing, use an official SMS panel.
- Do not shorten the delay between messages; rapid-fire sending can get the SIM restricted.
- Enter the modem panel password only in the panel itself or when the script asks for it, and never write it into any file.

## Version history

| Version | Description |
| --- | --- |
| 1 | Python script and the first console panel |
| 2 | Bookmarklet panel |
| 3 | Delivery verification against the device message list and automatic modem-storage cleanup |
| 3.1 | Current version, tested and in daily use |

Ideas for future development are recorded in [panel-expansion-ideas.md](panel-expansion-ideas.md).

## License

No license has been chosen yet; all rights are reserved by the author unless a license file is added.
