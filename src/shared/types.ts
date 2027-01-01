/** The parts of a message a person can edit as text, with images as cid: references. */
export interface Fields { subject: string; to: string; cc: string; bcc: string; html: string }

/** What the editor window works on. Images are data: URIs and only the inside of <body> is editable. */
export interface TemplateDoc {
  subject: string;
  to: string;
  cc: string;
  bcc: string;
  body: string;
  headStyles: string;
  bodyStyle: string;
  attachments: { filename: string; size: number }[];
}

/** A template the person keeps as an example to start from. */
export interface Preset { path: string; name: string; subject: string; doc: TemplateDoc }

export interface TemplateEdit {
  subject: string;
  to: string;
  cc: string;
  bcc: string;
  body: string;
}

export interface TemplateInfo {
  path: string;
  name: string;
  folder: string;
  subject: string;
  mtime: number;
  size: number;
}

export interface LibraryTree {
  root: string;
  folders: string[];
  templates: TemplateInfo[];
  /** Files opened from outside the library. Their paths start with a slash. */
  opened: OpenFile[];
}
export interface OpenFile { path: string; name: string; file: string; subject: string; size: number; unsaved: boolean }

export interface CustomValue {
  name: string;
  value: string;
  /** Ask for the value each time a template opens. `value` is then the suggestion. */
  ask: boolean;
}

export interface OwnColour { name: string; colour: string }

export interface Settings {
  library: string;
  theme: 'system' | 'dark' | 'light';
  dateFormat: string;
  language: string;
  font: string;
  fontSize: string;
  /** The person's own colours. */
  colours: OwnColour[];
  values: CustomValue[];
  /** Examples that come with the app and were removed from the window for a new template. */
  hiddenExamples: string[];
}

export interface FillReport {
  /** Placeholders with no value. */
  missing: string[];
  /** Custom values marked "ask each time". */
  ask: CustomValue[];
}
