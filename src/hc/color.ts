/** `#rgb`, `#rrggbb` or `#rrggbbaa` as `#rrggbb`; anything else (a CSS name, empty) as null. */
export function parseHexColor(value: string | null | undefined): string | null {
	const hex = value?.trim().replace(/^#/i, '').toLowerCase() ?? '';
	if (/^[0-9a-f]{3}$/.test(hex)) {
		return '#' + [...hex].map((digit) => digit + digit).join('');
	}
	return /^[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex) ? '#' + hex.slice(0, 6) : null;
}
