const TAG_OPEN = /<([^!?][\s\S]*?)>/g;

export function localName(tag) {
  const t = tag.trim().split(/\s/)[0];
  const i = t.indexOf(':');
  return (i >= 0 ? t.slice(i + 1) : t).replace(/^\//, '');
}

export function attrValue(openTag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = openTag.match(re);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

/** First text of direct child element matching localName (one level, non-greedy siblings). */
export function childText(fragment, childLocal) {
  const re = new RegExp(
    `<(?:[A-Za-z0-9._-]+:)?${childLocal}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9._-]+:)?${childLocal}>`,
    'i',
  );
  const m = fragment.match(re);
  if (!m) return null;
  return decodeXmlText(m[1].replace(/<[^>]+>/g, '').trim());
}

export function allChildBlocks(fragment, childLocal) {
  const re = new RegExp(
    `<(?:[A-Za-z0-9._-]+:)?${childLocal}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9._-]+:)?${childLocal}>`,
    'gi',
  );
  const out = [];
  let m;
  while ((m = re.exec(fragment))) out.push(m[1]);
  return out;
}

export function firstBlock(xml, local) {
  const re = new RegExp(
    `<(?:[A-Za-z0-9._-]+:)?${local}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9._-]+:)?${local}>`,
    'i',
  );
  const m = xml.match(re);
  return m ? m[0] : null;
}

export function innerBlock(xml, local) {
  const re = new RegExp(
    `<(?:[A-Za-z0-9._-]+:)?${local}\\b[^>]*>([\\s\\S]*?)<\\/(?:[A-Za-z0-9._-]+:)?${local}>`,
    'i',
  );
  const m = xml.match(re);
  return m ? m[1] : null;
}

export function decodeXmlText(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function escapeXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function rootLocalName(xml) {
  const m = xml.match(/<([A-Za-z0-9._-]+:)?([A-Za-z0-9._-]+)/);
  return m ? m[2] : null;
}

export function detectXmlProfile(xml) {
  const low = xml.toLowerCase();
  if (low.includes('urn:ferd:pdf:invoices:crossindustrydocument:invoice:1.0') || low.includes('factur-x'))
    return 'factur-x';
  if (low.includes('xrechnung') || low.includes('urn:cen.eu:en16931:2017')) return 'xrechnung';
  return 'en16931';
}

export function parseCiiDate(fragment) {
  const dts = firstBlock(fragment, 'IssueDateTime') || fragment;
  const inner = innerBlock(dts, 'DateTimeString') || childText(dts, 'DateTimeString');
  if (!inner) return null;
  const block = firstBlock(dts, 'DateTimeString') || '';
  const fmt = attrValue(block, 'format');
  const raw = typeof inner === 'string' ? inner.replace(/<[^>]+>/g, '').trim() : inner;
  if (fmt === '102' && /^\d{8}$/.test(raw)) {
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return raw || null;
}

export function parseAmount(fragment, tag = 'Amount') {
  const block = firstBlock(fragment, tag);
  if (!block) return null;
  const raw = childText(block, tag) ?? block.replace(/<[^>]+>/g, '').trim();
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}