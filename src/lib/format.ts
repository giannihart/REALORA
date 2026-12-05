export function formatMoney(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatPrice(value: number) {
  return formatMoney(value);
}

export function formatMoneyExact(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatCompactPrice(value: number) {
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    return `$${millions % 1 === 0 ? millions.toFixed(0) : millions.toFixed(1)}M`;
  }
  return `$${Math.round(value / 1000)}K`;
}

export function formatMapPinLabel(price: number, sold?: boolean) {
  const amount = formatCompactPrice(price);
  return sold ? `Sold ${amount}` : amount;
}

export function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

/** Title-case a person name for profile display (keeps hyphens / apostrophes). */
export function formatPersonName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  return trimmed
    .split(" ")
    .map((part) =>
      part
        .split("-")
        .map((chunk) =>
          chunk
            .split("'")
            .map((bit) =>
              bit ? bit.charAt(0).toUpperCase() + bit.slice(1).toLowerCase() : bit,
            )
            .join("'"),
        )
        .join("-"),
    )
    .join(" ");
}

/** USPS-style street-type abbreviations for card/list address lines. */
const STREET_TYPE_ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\bStreets\b/gi, "Sts"],
  [/\bStreet\b/gi, "St"],
  [/\bAvenues\b/gi, "Aves"],
  [/\bAvenue\b/gi, "Ave"],
  [/\bBoulevards\b/gi, "Blvd"],
  [/\bBoulevard\b/gi, "Blvd"],
  [/\bRoads\b/gi, "Rds"],
  [/\bRoad\b/gi, "Rd"],
  [/\bDrives\b/gi, "Drs"],
  [/\bDrive\b/gi, "Dr"],
  [/\bLanes\b/gi, "Lns"],
  [/\bLane\b/gi, "Ln"],
  [/\bCourts\b/gi, "Cts"],
  [/\bCourt\b/gi, "Ct"],
  [/\bPlaces\b/gi, "Pls"],
  [/\bPlace\b/gi, "Pl"],
  [/\bTerraces\b/gi, "Ters"],
  [/\bTerrace\b/gi, "Ter"],
  [/\bCircles\b/gi, "Cirs"],
  [/\bCircle\b/gi, "Cir"],
  [/\bHighways\b/gi, "Hwy"],
  [/\bHighway\b/gi, "Hwy"],
  [/\bParkways\b/gi, "Pkwy"],
  [/\bParkway\b/gi, "Pkwy"],
  [/\bExpressways\b/gi, "Expy"],
  [/\bExpressway\b/gi, "Expy"],
  [/\bSquares\b/gi, "Sq"],
  [/\bSquare\b/gi, "Sq"],
  [/\bTrails\b/gi, "Trl"],
  [/\bTrail\b/gi, "Trl"],
  [/\bPlazas\b/gi, "Plz"],
  [/\bPlaza\b/gi, "Plz"],
  [/\bAlleys\b/gi, "Aly"],
  [/\bAlley\b/gi, "Aly"],
  [/\bBridges\b/gi, "Brg"],
  [/\bBridge\b/gi, "Brg"],
  [/\bCrossings\b/gi, "Xing"],
  [/\bCrossing\b/gi, "Xing"],
  [/\bHeights\b/gi, "Hts"],
  [/\bPoints\b/gi, "Pts"],
  [/\bPoint\b/gi, "Pt"],
  [/\bRidges\b/gi, "Rdgs"],
  [/\bRidge\b/gi, "Rdg"],
  [/\bNortheast\b/gi, "NE"],
  [/\bNorthwest\b/gi, "NW"],
  [/\bSoutheast\b/gi, "SE"],
  [/\bSouthwest\b/gi, "SW"],
  [/\bNorth\b/gi, "N"],
  [/\bSouth\b/gi, "S"],
  [/\bEast\b/gi, "E"],
  [/\bWest\b/gi, "W"],
];

export function abbreviateStreetAddress(address: string): string {
  let out = address;
  for (const [pattern, replacement] of STREET_TYPE_ABBREVIATIONS) {
    out = out.replace(pattern, replacement);
  }
  // Drop trailing periods on street-type abbreviations already in the source.
  return out.replace(
    /\b(Sts?|Aves?|Blvd|Rds?|Drs?|Lns?|Cts?|Pls?|Ters?|Cirs?|Hwy|Pkwy|Expy|Sq|Trl|Plz|Aly|Brg|Xing|Hts|Pts?|Rdgs?)\./g,
    "$1",
  );
}

/** List price ÷ living area (interior sqft). Null when sqft is missing or invalid. */
export function pricePerSqft(price: number, sqft: number): number | null {
  if (!Number.isFinite(price) || !Number.isFinite(sqft) || sqft <= 0) return null;
  return Math.round(price / sqft);
}

export function formatCompactMillions(value: number): string {
  const millions = value / 1_000_000;
  const digits = millions >= 10 ? 1 : 1;
  return `$${millions.toFixed(digits)}M`.replace(".0M", "M");
}

export function formatDateLabel(iso: string): string {
  return iso;
}

export function monthFromIso(iso: string): string {
  const [year, month, day] = iso.split("-");
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const m = Number(month);
  return `${months[m - 1] ?? month} ${Number(day)}, ${year}`;
}

export function shortDue(iso: string): string {
  const [, month, day] = iso.split("-");
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${months[Number(month) - 1]} ${Number(day)}`;
}

/** US phone as typed: (805) 931-4123. Keeps at most 10 digits. */
export function formatPhoneInput(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  digits = digits.slice(0, 10);
  if (digits.length === 0) return "";
  if (digits.length < 4) return `(${digits}`;
  if (digits.length < 7) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}
