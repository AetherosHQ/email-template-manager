# Email Template Manager

Create, edit and organise Outlook email templates (`.emltpl`), fill in dates and company details, and open the result in Outlook as a message ready to send.

![The template library and editor](docs/screenshot.png)

The macOS version works with Outlook for Mac. The Windows version has not been tested yet.

## Features

- Folders of templates, with search, drag and drop, duplicate, delete and undo
- Changes save as you type
- Editor for fonts, colours, lists, links, tables, borders on each side of a cell, and images
- SVG import, converted to PNG so every recipient sees the picture
- Placeholders such as `{{vat_number}}`, `{{today}}` or `{{today+30:d MMMM yyyy:it}}`
- Import and export of single templates or whole folders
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

Node.js 22 or later.

```sh
npm install
node node_modules/electron/install.js   # only if npm skipped Electron's install script
npm start            # run
npm run check        # types
npm test             # library, file format and placeholders
npm run test:app     # drives the app through every feature
npm run pack:mac     # release/*.dmg and *.zip
npm run pack:win     # release/*.exe
```

`src/main` holds the files, library and Outlook side, `src/renderer` the window, and `src/shared` the placeholder rules.

## Licence

MIT, by Hoang Huynh "Aetheros". The Aetheros name, monogram and app icon belong to the author and are not covered by the licence. Libraries and fonts keep their own licences, listed in `THIRD-PARTY-LICENCES.txt` inside the app.

Outlook is a trademark of Microsoft. This project is not affiliated with Microsoft.
