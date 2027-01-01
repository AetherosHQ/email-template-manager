# Email Template Manager

Create, edit and organise Outlook email templates (`.emltpl`), fill in dates and company details, and open the result in Outlook as a message ready to send.

![The template library and editor](docs/screenshot.png)

![The examples to start a new template from](docs/gallery.png)

![The components sidebar, with a gantt in the message](docs/components.png)

![The HTML view, with code beside the message](docs/html-view.png)

It is written in Rust with [Tauri](https://tauri.app) and uses the browser engine already in macOS and Windows, so the app takes a few megabytes. The Mac version needs macOS 13 or later on Apple silicon. The Windows version needs Windows 10 or 11.

## Features

- Folders of templates, with search, drag and drop, duplicate, delete and undo
- Changes save in the app as you type
- Open works on a file anywhere on the computer, and Import brings a copy into the library. In both cases the original file changes only when you press Save to File
- Editor for fonts, colours, lists, links, tables, borders on each side of a cell, and images
- SVG import, converted to PNG so every recipient sees the picture
- Placeholders such as `{{vat_number}}`, `{{today}}` or `{{today+30:d MMMM yyyy:it}}`
- Ten example templates to start from, among them an invoice, a newsletter and an event invitation. Add your own templates to them, and remove the ones you do not need
- Click a table or an image to select it: a sidebar sets its size, position, spacing, borders and colours, and replaces, downloads or copies images
- 39 components to click or drag into a message: headers, columns, steps, figures, price tables, a gantt, a calendar, charts and more, in a colour you choose. They fit wide windows, a narrow reading pane and phones, and keep their spacing in replies
- Headers and footers are text that you edit by typing. A picture version, with your text or logo, keeps its exact colour in Outlook's dark mode
- A colour palette with named presets, and your own named colours
- HTML view: indented code beside the message, and each side follows the other
- Import and export of single templates or whole folders. Export writes `.emltpl` for Outlook on a Mac, `.oft` for Outlook on Windows and `.eml` for most mail apps, each with a readable plain-text version
- Light and dark themes

The library is a normal folder of `.emltpl` files, `Documents/Outlook Templates` by default. The app never sends mail and has no account or telemetry. Outlook saves a draft each time you open a template.

## Placeholders

| Write | Get |
| --- | --- |
| `{{today}}` | Today's date in the default format |
| `{{today+30}}`, `{{today-1m}}` | 30 days later, one month earlier (`d`, `w`, `m`, `y`) |
| `{{today:d MMMM yyyy:fr}}` | A date in a chosen format and language |
| `{{now}}`, `{{day}}`, `{{month}}`, `{{year}}`, `{{week}}` | Time, weekday, month, year, ISO week |
| `{{vat_number}}` | A value from the Placeholders screen |

They work in the text, links, subject and addresses. A value marked "Ask each time", or one that is missing, is requested before the template opens.

## Install

There is no published installer yet, so build the app with the steps below. `npm run pack:mac` makes a disk image for Macs with Apple silicon.

The app has no Apple developer signature. If you copy it to another Mac, macOS blocks it the first time. Try to open it once, then go to System Settings > Privacy & Security and choose Open Anyway.

## Build

You need Node.js 22 or later and [Rust](https://rustup.rs). On a Mac, also the Xcode command line tools (`xcode-select --install`).

```sh
npm install
npm start            # run
npm run check        # types
npm test             # placeholders
npm run test:rust    # library and file format
npm run test:app     # every feature, in Safari's engine (first: npx playwright-core install webkit)
npm run pack:mac     # release/*.app and *.dmg
npm run pack:win     # release/*.exe, on Windows
```

GitHub builds the Windows installer and tests the real app on Windows for every change to `main`.

`app` holds the Rust side: files, library, menus and Outlook. `src/renderer` is the window, and `src/shared` the placeholder rules.

## Licence

MIT, by Hoang Huynh "Aetheros". The Aetheros name, monogram and app icon belong to the author and are not covered by the licence. Libraries and fonts keep their own licences, listed in `THIRD-PARTY-LICENCES.txt` inside the app.

Outlook is a trademark of Microsoft. This project is not affiliated with Microsoft.
