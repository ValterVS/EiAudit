import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

export const maxAuditUrlLength = 2048;

type UrlValidation = { ok: true; url: string } | { ok: false; message: string };

const localSuffixes = [".localhost", ".local", ".internal", ".home.arpa", ".lan", ".corp", ".test", ".invalid", ".example", ".onion"];
const ipv6Global = ipaddr.IPv6.parse("2000::");
const reservedV6 = ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"].map(
  (prefix) => ipaddr.IPv6.parseCIDR(prefix),
);
const reservedV4 = ["192.0.0.0/24", "192.88.99.0/24"].map(
  (prefix) => ipaddr.IPv4.parseCIDR(prefix),
);

export function isPublicIp(input: string) {
  if (!isIP(input)) return false;
  const address = ipaddr.parse(input);
  if (address instanceof ipaddr.IPv6) {
    return (
      address.range() === "unicast" &&
      address.match(ipv6Global, 3) &&
      !reservedV6.some(([network, bits]) => address.match(network, bits))
    );
  }
  return (
    address.range() === "unicast" &&
    !reservedV4.some(([network, bits]) => address.match(network, bits))
  );
}

function isPublicHost(host: string) {
  const hostname = host.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(hostname)) return isPublicIp(hostname);

  const labels = hostname.split(".");
  return (
    labels.length >= 2 &&
    hostname.length <= 253 &&
    labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
    !localSuffixes.some((suffix) => hostname.endsWith(suffix))
  );
}

export function validateAuditUrl(input: string): UrlValidation {
  const value = input.trim();
  if (!value) return { ok: false, message: "Informe a URL do site." };
  if (input.length > maxAuditUrlLength) {
    return { ok: false, message: "A URL deve ter até 2.048 caracteres." };
  }

  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  // WHATWG accepts backslashes and can silently discard embedded whitespace.
  if (!authority || /[\\\s\p{Cc}]/u.test(value)) {
    return { ok: false, message: "Informe uma URL completa que comece com https:// ou http://." };
  }

  const url = URL.parse(value);
  if (!url) return { ok: false, message: "Informe uma URL válida." };
  if (authority.includes("@") || url.username || url.password) {
    return { ok: false, message: "A URL deve estar livre de credenciais." };
  }
  if (url.port) {
    return { ok: false, message: "Use a porta padrão do protocolo da URL." };
  }
  if (!isPublicHost(url.hostname)) {
    return { ok: false, message: "Informe o endereço de um site público." };
  }

  url.hostname = url.hostname.replace(/\.$/, "");
  url.hash = "";
  if (url.href.length > maxAuditUrlLength) {
    return { ok: false, message: "A URL deve ter até 2.048 caracteres após a normalização." };
  }
  return { ok: true, url: url.href };
}
