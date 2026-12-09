/**
 * Curated FAQ knowledge base for the public "Ask anything" box.
 * Versioned in-repo. This is the ONLY source the box may speak from.
 *
 * Sources: site FAQ copy (savings / sell / how-it-works / mortgage) verbatim
 * where possible, plus settled Realora product facts.
 */

export const FAQ_KB_VERSION = "faq-kb-v1";

export type FaqKbEntry = {
  id: string;
  question: string;
  answer: string;
  tags: string[];
};

/** Platform-voice fallback when the KB cannot answer. */
export const FAQ_FALLBACK_ANSWER =
  "That isn’t covered in what we publish here. Check the questions above on this page, or email support@realora.com and we’ll help you from there.";

export const FAQ_RATE_LIMIT_ANSWER =
  "You’re asking a bit quickly. Wait a moment and try again.";

export const FAQ_BUDGET_FALLBACK_ANSWER =
  "We’re answering from our published FAQ only right now. Check the questions above, or email support@realora.com.";

export const FAQ_KB: readonly FaqKbEntry[] = [
  {
    id: "fee-1pct",
    question: "What is Realora’s 1%?",
    answer:
      "On listed deals, Realora always represents the seller at 1% of the sale price, paid at closing from proceeds. Optional +1% to a buyer’s agent is your election and is never Realora’s take on the seller side.",
    tags: [
      "fee",
      "1%",
      "one percent",
      "cost",
      "price",
      "commission",
      "brokerage",
      "pay",
      "paid",
      "closing",
      "charge",
      "charge sellers",
      "how much",
      "listing",
      "seller",
      "sellers",
      "realora",
    ],
  },
  {
    id: "fee-when-pay",
    question: "When do I pay?",
    answer:
      "Realora’s fee is paid at closing from sale proceeds. There is no upfront listing fee for the brokerage services covered by the 1%. The fee is never collected by card on the platform.",
    tags: [
      "pay",
      "payment",
      "when",
      "upfront",
      "card",
      "credit card",
      "billing",
      "invoice",
      "closing",
      "proceeds",
    ],
  },
  {
    id: "fee-cover",
    question: "What does the 1% cover?",
    answer:
      "Pricing support, media, listing and marketing, offer verification and management, and coordination through closing. Paid at closing from proceeds, never upfront. Attorney, title, and lender costs remain yours.",
    tags: ["cover", "includes", "services", "what do i get", "1%", "fee"],
  },
  {
    id: "buyer-agent-election",
    question: "Who does Realora represent?",
    answer:
      "On listed deals, Realora always represents the seller. Optional +1% to a buyer’s agent is the seller’s election. Buyer fee is never Realora’s take on the seller side.",
    tags: [
      "represent",
      "seller",
      "buyer",
      "agent",
      "buyer agent",
      "co-broke",
      "cobroke",
      "+1%",
      "optional",
      "side",
    ],
  },
  {
    id: "traditional-fee",
    question: "How is the traditional ~5.5% calculated?",
    answer:
      "It is a planning estimate for a typical full-service split: about 3% to the listing side and about 2.5% to a buyer’s agent. Actual brokerage fees vary by agreement.",
    tags: ["traditional", "5.5%", "5.5", "compare", "usual", "typical", "split"],
  },
  {
    id: "closing-costs-estimates",
    question: "Are the closing costs exact?",
    answer:
      "No. NYC transfer tax (RPTT), NYS transfer tax, and attorney figures are planning estimates. Your attorney provides exact amounts before you commit.",
    tags: [
      "closing",
      "costs",
      "exact",
      "estimate",
      "tax",
      "rptt",
      "transfer",
      "attorney fees",
    ],
  },
  {
    id: "estimated-net",
    question: "What does estimated net include?",
    answer:
      "Sale price minus brokerage fees and the estimated seller closing costs shown. It does not subtract mortgage payoff, co-op flip tax, credits, or other deal-specific items.",
    tags: ["net", "net sheet", "estimated net", "proceeds", "take home", "savings"],
  },
  {
    id: "attorney-required",
    question: "Do I still need an attorney?",
    answer:
      "Yes. In New York, attorneys draft and review the contract of sale. Realora coordinates them and never replaces counsel. Deposits stay in the seller’s attorney’s escrow.",
    tags: [
      "attorney",
      "lawyer",
      "counsel",
      "contract",
      "draft",
      "escrow",
      "deposit",
      "new york",
    ],
  },
  {
    id: "no-client-money",
    question: "Does Realora hold my deposit or escrow?",
    answer:
      "No. Realora never holds client money or escrow. Deposits are held by the seller’s attorney’s escrow. Attorneys draft contracts; the platform coordinates.",
    tags: [
      "escrow",
      "deposit",
      "hold",
      "money",
      "client money",
      "trust",
      "funds",
      "attorney escrow",
    ],
  },
  {
    id: "no-tours",
    question: "Does Realora show the home?",
    answer:
      "No. Realora does not conduct, host, staff, schedule, or book tours or showings. Buyers may visit on their own. Listing media can include a 3D / Matterport-style walkthrough as photography product.",
    tags: [
      "tour",
      "tours",
      "showing",
      "showings",
      "open house",
      "visit",
      "viewing",
      "matterport",
      "3d",
    ],
  },
  {
    id: "process-list-to-close",
    question: "How does the process work from list to close?",
    answer:
      "You list with Realora at 1%. We help with pricing, media, and going live. Verified buyers submit offers on the platform. When you accept, attorneys draft the contract; Realora coordinates deadlines and diligence. At closing the 1% fee is paid from proceeds. Realora never holds escrow.",
    tags: [
      "process",
      "how it works",
      "steps",
      "list",
      "close",
      "closing",
      "timeline",
      "workflow",
      "offer",
    ],
  },
  {
    id: "not-a-lender",
    question: "Is Realora a lender?",
    answer:
      "No. Realora is not a lender or mortgage broker and does not make credit decisions. Loans come from independent lenders you choose. Including ones you already work with.",
    tags: ["lender", "mortgage", "loan", "credit", "financing", "bank"],
  },
  {
    id: "credit-pull",
    question: "Does this hurt my credit?",
    answer:
      "No. Completing the packet on Realora does not pull your credit. A lender may run a credit check later only if you continue with them off the platform.",
    tags: ["credit", "credit score", "hard pull", "soft pull", "hurt"],
  },
  {
    id: "who-sees-info",
    question: "Who sees my information?",
    answer:
      "Your packet goes only to the lender you direct us to send it to, with your consent on record. Realora does not sell your information.",
    tags: [
      "privacy",
      "information",
      "data",
      "who sees",
      "sell",
      "consent",
      "packet",
      "lender",
    ],
  },
  {
    id: "buying-power-number",
    question: "What is the buying-power number?",
    answer:
      "It is Realora’s estimate from the income, debts, and cash you enter, not a lender’s commitment. It becomes your lender’s number on Realora once a pre-approval letter is confirmed through the platform.",
    tags: [
      "buying power",
      "buying-power",
      "pre-approval",
      "estimate",
      "number",
      "afford",
      "range",
    ],
  },
  {
    id: "own-lender",
    question: "Can I use my own lender?",
    answer:
      "Yes. You may introduce any lender you choose. If you already have a pre-approval letter, upload it on your Financing page instead of starting a new packet.",
    tags: [
      "own lender",
      "my lender",
      "choose lender",
      "pre-approval",
      "financing",
      "upload",
    ],
  },
  {
    id: "reach-human",
    question: "How do I reach a human?",
    answer:
      "Email support@realora.com. If you already have a portal account, message from your portal and we’ll pick it up there.",
    tags: [
      "contact",
      "support",
      "help",
      "human",
      "email",
      "reach",
      "talk to someone",
      "phone",
      "call",
    ],
  },
] as const;
