/**
 * Writes the expanded extraction scorecard PDFs under fixtures/.
 * Ground-truth JSON files are authored separately and must not be edited
 * from model output. This script only emits PDFs whose text matches those
 * pre-authored values.
 *
 * Does not touch fixtures/sample-contract.pdf.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const FIXTURES = {
  "cash-brownstone": [
    "CONTRACT OF SALE. NEW YORK RESIDENTIAL ONE-FAMILY TOWNHOUSE",
    "This Contract of Sale is made as of the Contract Date stated below, between the Seller and the Buyer named below, for the Premises described below, located in the State of New York.",
    "Seller: Nora Quill Holdings LLC",
    "Buyer: Ethan Park",
    "Premises address: 47 Willow Place, Brooklyn, NY 11201",
    "The Premises is a one-family brownstone dwelling. No condominium or cooperative interest is conveyed.",
    "Contract date: 2026-09-15",
    "Purchase price: $3,400,000.00 (three million four hundred thousand and 00/100 dollars), being 340000000 cents.",
    "Deposit amount: $340,000.00 (34000000 cents). Deposit holder name: Quill & Partners LLP. The deposit is paid on signing and held in attorney escrow. REALORA never holds escrow money.",
    "Financing: This is an all-cash purchase. Buyer is not obtaining mortgage financing. There is no financing type, no mortgage amount, and no mortgage commitment deadline under this Contract.",
    "Closing target: Closing shall take place on or about 2026-11-15. Outside date: 2026-11-30.",
    "Contingencies with dates:",
    "Inspection contingency date: 2026-09-29.",
    "Condo rider present: no. There is no condominium rider attached to this Contract.",
    "Inclusions notes: Built-in bookshelves and garden tools",
    "Exclusions notes: Seller's piano",
    "This is a fictional sample prepared for REALORA contract-extraction tests. The names, address, and figures are invented.",
    "IN WITNESS WHEREOF the parties have executed this Contract as of the Contract Date.",
  ],
  "financed-fha-house": [
    "CONTRACT OF SALE. NEW YORK RESIDENTIAL TWO-FAMILY HOUSE",
    "This Contract of Sale is made as of the Contract Date stated below, between the Seller and the Buyer named below, for the Premises described below, located in the State of New York.",
    "Seller: Rivera Family Trust",
    "Buyer: Camille Ortiz",
    "Premises address: 902 Rogers Avenue, Brooklyn, NY 11226",
    "The Premises is a two-family residential building (1–4 family house). No condominium unit is conveyed.",
    "Contract date: 2026-08-01",
    "Purchase price: $1,125,000.00 (one million one hundred twenty-five thousand and 00/100 dollars), being 112500000 cents.",
    "Deposit amount: $56,250.00 (5625000 cents). Deposit holder name: Ortiz Closing Counsel P.C. The deposit is paid on signing and held in attorney escrow. REALORA never holds escrow money.",
    "Financing type: FHA. Mortgage amount: $1,012,500.00 (101250000 cents). Mortgage commitment deadline: 2026-10-15.",
    "This Contract is contingent on Buyer obtaining a written FHA-insured mortgage commitment on or before the mortgage commitment deadline of 2026-10-15.",
    "Closing target: Closing shall take place on or about 2026-12-10. Outside date: 2026-12-20.",
    "Contingencies with dates:",
    "FHA appraisal contingency date: 2026-09-01.",
    "Mortgage commitment contingency date: 2026-10-15.",
    "Condo rider present: no. There is no condominium rider.",
    "Inclusions notes: Two refrigerators and basement washer",
    "Exclusions notes: Seller's workshop tools",
    "This is a fictional sample prepared for REALORA contract-extraction tests.",
    "IN WITNESS WHEREOF the parties have executed this Contract as of the Contract Date.",
  ],
  "coop-board": [
    "CONTRACT OF SALE. NEW YORK COOPERATIVE APARTMENT",
    "This Contract of Sale is made as of the Contract Date stated below, between the Seller and the Buyer named below, for the Premises described below, located in the State of New York.",
    "Seller: Helene Marks",
    "Buyer: Devon Blake",
    "Premises address: 210 W 70th Street, Apt 12C, New York, NY 10023",
    "The Premises is a cooperative apartment. Buyer purchases the shares allocated to Apt 12C and the appurtenant proprietary lease. This is not a condominium conveyance.",
    "Contract date: 2026-07-20",
    "Purchase price: $875,000.00 (eight hundred seventy-five thousand and 00/100 dollars), being 87500000 cents.",
    "Deposit amount: $87,500.00 (8750000 cents). Deposit holder name: Marks Realty Escrow. The deposit is paid on signing and held in escrow. REALORA never holds escrow money.",
    "Financing type: Conventional. Mortgage amount: $700,000.00 (70000000 cents). Mortgage commitment deadline: 2026-09-30.",
    "Closing target: Closing shall take place on or about 2026-11-01. Outside date: 2026-11-15.",
    "Contingencies with dates:",
    "Board approval contingency date: 2026-09-15. The cooperative board must approve the Buyer.",
    "Mortgage commitment contingency date: 2026-09-30.",
    "Condo rider present: no. Cooperative proprietary lease; no condominium rider is attached.",
    "Inclusions notes: Through-wall AC unit",
    "Exclusions notes: Dining chairs",
    "This is a fictional sample prepared for REALORA contract-extraction tests.",
    "IN WITNESS WHEREOF the parties have executed this Contract as of the Contract Date.",
  ],
  "dense-legalese": [
    "CONTRACT OF SALE — NEW YORK RESIDENTIAL CONDOMINIUM (LONG FORM)",
    "WHEREAS the undersigned parties desire to memorialize a transfer of residential condominium property in Kings County, and WHEREAS the Seller known in this instrument as Ashford Line LLC and the Buyer known jointly as Mira Chen and Leo Vargas have negotiated the principal commercial terms that follow, NOW THEREFORE, in consideration of the mutual covenants herein and for other good and valuable consideration the receipt of which is acknowledged, the parties agree as follows.",
    "The Premises that is the subject of this Contract is the residential condominium unit commonly known as 55 Pierrepont Street, Apt 9A, Brooklyn, NY 11201, together with its undivided common interest in The Pierrepont House Condominium, and the Contract Date upon which this instrument is deemed made is 2026-06-12.",
    "For the Premises the agreed Purchase Price is the sum of one million six hundred eighty thousand and 00/100 dollars ($1,680,000.00), which the parties record for accounting purposes as 168000000 cents, payable as elsewhere provided, and contemporaneously with execution Buyer shall deliver a Contract deposit of one hundred sixty-eight thousand and 00/100 dollars ($168,000.00 / 16800000 cents) to be held by Pierrepont Counsel LLP as escrow agent for Seller's attorney, it being understood that REALORA never holds escrow money.",
    "Buyer intends to finance a portion of the Purchase Price by obtaining a conventional residential mortgage loan in the principal amount of one million two hundred sixty thousand and 00/100 dollars ($1,260,000.00 / 126000000 cents), and this Contract is expressly contingent upon Buyer receiving a written conventional mortgage commitment on or before 2026-08-28, which date is the mortgage commitment deadline for all purposes of this Contract; financing type for the avoidance of doubt is Conventional.",
    "Subject to the contingencies hereafter named, Closing shall occur on or about 2026-10-05, and in no event later than the outside date of 2026-10-20 unless the parties extend that outside date in a signed writing.",
    "Without limiting other remedies, this Contract is contingent upon (i) a Mortgage commitment dated no later than 2026-08-28 and (ii) Board approval of the condominium board dated no later than 2026-08-10.",
    "A Condominium Rider is attached to and made a part of this Contract (condo rider present: yes), and said Rider governs board package timing, offering-plan representations, and unit-level disclosures.",
    "Personal property: kitchen appliances as presently installed are included; personal artwork in the foyer is excluded.",
    "Inclusions notes: Kitchen appliances as presently installed",
    "Exclusions notes: Personal artwork in the foyer",
    "Any term not expressly stated is omitted and shall not be inferred. This is a fictional sample prepared for REALORA contract-extraction tests.",
    "IN WITNESS WHEREOF the parties have executed this Contract as of the Contract Date.",
  ],
  "rider-amendment": [
    "CONTRACT OF SALE. NEW YORK RESIDENTIAL CONDOMINIUM",
    "This Contract of Sale is made as of the Contract Date stated below, between the Seller and the Buyer named below, for the Premises described below, located in the State of New York.",
    "Seller: Beacon Court Owners Corp.",
    "Buyer: Sara Nguyen",
    "Premises address: 88 Beacon Court, Unit 6F, Brooklyn, NY 11215",
    "Contract date: 2026-05-01",
    "Purchase price: $2,000,000.00 (two million and 00/100 dollars), being 200000000 cents.",
    "Deposit amount: $200,000.00 (20000000 cents). Deposit holder name: Beacon Escrow Desk. The deposit is paid on signing and held in attorney escrow. REALORA never holds escrow money.",
    "Financing type: Conventional. Mortgage amount: $1,560,000.00 (156000000 cents). Mortgage commitment deadline: 2026-07-15.",
    "Closing target: Closing shall take place on or about 2027-02-01. Outside date: 2027-02-28.",
    "Contingencies with dates:",
    "Mortgage commitment contingency date: 2026-07-15.",
    "Inspection contingency date: 2026-05-20.",
    "Condo rider present: yes. A Condominium Rider is attached.",
    "Inclusions notes: Washer and dryer in unit",
    "Exclusions notes: None",
    "FIRST AMENDMENT / RIDER TO CONTRACT OF SALE",
    "This First Amendment and Rider is executed as of the Contract Date and overrides the body of the Contract where inconsistent. The parties agree that the Purchase Price is amended to $1,950,000.00 (one million nine hundred fifty thousand and 00/100 dollars), being 195000000 cents; that the Deposit amount is amended to $195,000.00 (19500000 cents) still held by Beacon Escrow Desk; and that Closing shall instead take place on or about 2027-03-15 with Outside date 2027-03-31. All other terms of the Contract remain in force. Ground-truth extraction must use these amended values, not the superseded body figures.",
    "This is a fictional sample prepared for REALORA contract-extraction tests.",
    "IN WITNESS WHEREOF the parties have executed this Contract and Rider as of the Contract Date.",
  ],
  "absent-fields": [
    "CONTRACT OF SALE. NEW YORK RESIDENTIAL",
    "Seller: Oak & Pine Realty LLC",
    "Buyer: Jordan Lee",
    "Premises address: 16 Grove Street, New York, NY 10014",
    "Contract date: 2026-04-18",
    "Purchase price: $2,100,000.00 (210000000 cents).",
    "This is an all-cash purchase. Buyer is not obtaining mortgage financing. No financing type, mortgage amount, or commitment deadline is stated because none applies.",
    "Closing target: Closing shall take place on or about 2026-06-30. Outside date: 2026-07-15.",
    "No contract deposit amount is stated in this instrument. No deposit holder is named.",
    "No named contingencies with dates appear in this Contract.",
    "This Contract is silent as to whether a condominium rider is present; none is attached and none is denied in express words.",
    "This Contract does not list inclusions notes and does not list exclusions notes.",
    "Any field not stated is omitted and shall not be inferred. This is a fictional sample prepared for REALORA contract-extraction tests.",
    "IN WITNESS WHEREOF the parties have executed this Contract as of the Contract Date.",
  ],
  "spelled-formats": [
    "CONTRACT OF SALE. NEW YORK RESIDENTIAL CONDOMINIUM",
    "Seller: Lumen Nest LLC",
    "Buyer: Avery Kim",
    "Premises address: 12 E. 8th St., Unit 3A, NYC 10003",
    "Contract date: October 3rd, 2026",
    "Purchase price: Nine Hundred Fifty Thousand and 00/100 Dollars ($950,000.00), being nine hundred fifty thousand dollars, recorded as 95000000 cents.",
    "Deposit: Ninety-Five Thousand Dollars ($95,000.00 / 9500000 cents). Deposit holder name: Eighth Street Law Group. Held in attorney escrow. REALORA never holds escrow money.",
    "Financing type: Jumbo. Mortgage amount: Seven Hundred Sixty Thousand Dollars ($760,000.00 / 76000000 cents). Mortgage commitment deadline: November 20, 2026.",
    "Closing: on or about December 28, 2026. Outside date: January 10, 2027.",
    "Contingencies with dates:",
    "Mortgage commitment contingency date: November 20, 2026.",
    "Inspection contingency date: October 17, 2026.",
    "Condo rider present: yes.",
    "Inclusions notes: Window A/C and blackout shades",
    "Exclusions notes: Seller's bookshelf collection",
    "This is a fictional sample prepared for REALORA contract-extraction tests.",
    "IN WITNESS WHEREOF the parties have executed this Contract as of the Contract Date.",
  ],
};

async function writePdf(id, paragraphs) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const ink = rgb(0.05, 0.08, 0.1);
  let page = pdf.addPage([612, 792]);
  let y = 740;

  function write(text, size, face, leading) {
    const width = 504;
    const words = text.split(/\s+/);
    let line = "";
    const flush = () => {
      if (!line) return;
      if (y < 64) {
        page = pdf.addPage([612, 792]);
        y = 740;
      }
      page.drawText(line, { x: 54, y, size, font: face, color: ink });
      y -= leading;
      line = "";
    };
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (face.widthOfTextAtSize(next, size) > width) flush();
      line = line ? `${line} ${word}` : word;
    }
    flush();
  }

  write(paragraphs[0], 14, bold, 20);
  y -= 8;
  for (let i = 1; i < paragraphs.length; i += 1) {
    const face =
      paragraphs[i].includes(":") && paragraphs[i].length < 90 ? bold : font;
    write(paragraphs[i], 11, face, 15);
    y -= 5;
  }

  const bytes = await pdf.save();
  const out = resolve(process.cwd(), `fixtures/${id}.pdf`);
  writeFileSync(out, bytes);
  console.log(`Wrote ${out} (${bytes.length} bytes, ${pdf.getPageCount()} pages)`);
}

for (const [id, paragraphs] of Object.entries(FIXTURES)) {
  await writePdf(id, paragraphs);
}

console.log(`Generated ${Object.keys(FIXTURES).length} fixtures (sample-contract untouched).`);
