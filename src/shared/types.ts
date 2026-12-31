export interface MailPart {
  /** Content-ID without angle brackets, when the HTML refers to this part. */
  cid?: string;
  filename: string;
  mime: string;
  data: Buffer;
}

/** A template file taken apart. `html` holds the whole document, with images as cid: references. */
export interface Mail {
  subject: string;
  to: string;
  cc: string;
  bcc: string;
  html: string;
  inline: MailPart[];
  attachments: MailPart[];
  /** Header lines the app does not edit, kept word for word. */
  extraHeaders: string[];
}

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
}

export interface CustomValue {
  name: string;
  value: string;
  /** Ask for the value each time a template opens. `value` is then the suggestion. */
  ask: boolean;
}

export interface Settings {
  library: string;
  theme: 'system' | 'dark' | 'light';
  dateFormat: string;
  language: string;
  font: string;
  fontSize: string;
  colours: string[];
  values: CustomValue[];
}

export interface FillReport {
  /** Placeholders with no value. */
  missing: string[];
  /** Custom values marked "ask each time". */
  ask: CustomValue[];
}
