// SPDX-License-Identifier: AGPL-3.0-only

/** Words that show in capitals in a label. */
const ACRONYMS: Record<string, string> = {
  api: "API",
  csv: "CSV",
  html: "HTML",
  http: "HTTP",
  https: "HTTPS",
  id: "ID",
  ids: "IDs",
  ip: "IP",
  json: "JSON",
  sql: "SQL",
  ssl: "SSL",
  tls: "TLS",
  ttl: "TTL",
  uri: "URI",
  url: "URL",
  urls: "URLs",
  utc: "UTC",
  xml: "XML",
};

/** The words of a key: "chatId", "hello_label", "max-items" and "HTTPMethod" all split. */
function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_\-.]+/)
    .filter((word) => word.length > 0);
}

/**
 * A label for a config key that has no title. "chatId" gives "Chat ID" and "hello_label" gives
 * "Hello Label". With `sentence`, only the first word starts with a capital: "Base URL".
 */
export function fieldLabel(key: string, options: { sentence?: boolean } = {}): string {
  const list = words(key);
  if (list.length === 0) return key;
  return list
    .map((word, index) => {
      const acronym = ACRONYMS[word.toLowerCase()];
      if (acronym) return acronym;
      if (options.sentence && index > 0) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}
