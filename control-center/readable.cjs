// Readable text for the user (Claude Code, 2026-11-22).
// Vault notes are full of [[links]], tables and ** marks. A small model like MiMo copied those symbols into its
// answers. plainNotes() cleans notes before any model reads them; readableReply() cleans answers before he sees them.
// Code inside ``` fences is never changed (Sherlock HQ shows it as a code block).

const WIKI = /\[\[([^\]|#]+)(?:[#|]([^\]]*))?\]\]/g;
const unwiki = (_m, a, b) => String(b || a).trim();

function tableRow(row, sep) {
  return row.split('|').map((c) => c.trim()).filter(Boolean).join(sep);
}

function plainNotes(text) {
  return String(text || '')
    .replace(/^﻿/, '')
    .replace(WIKI, unwiki)
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}[-|: \t]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_m, row) => tableRow(row, ', '))
    .replace(/^#{1,6}[ \t]+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

function cleanProse(part) {
  return part
    .replace(WIKI, unwiki)
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?;:]|$)/g, '$1$2')
    .replace(/^#{1,6}[ \t]+/gm, '')
    .replace(/^([ \t]*)[*+][ \t]+/gm, '$1- ')
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}[-|: \t]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_m, row) => tableRow(row, ' - '))
    .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
    .replace(/\$\$([^$]+)\$\$/g, '$1')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\\(?:times|cdot)/g, 'x')
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '$1/$2')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
}

function readableReply(text) {
  const raw = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  return raw.split(/(```[\s\S]*?```)/g).map((part) => (part.startsWith('```') ? part : cleanProse(part))).join('').trim();
}

module.exports = { plainNotes, readableReply };
