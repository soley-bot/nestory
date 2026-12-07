export type PageHelpContent = {
  title: string;
  purpose: string;
  steps: readonly [string, string, string];
  example: string;
  questions: readonly { question: string; answer: string }[];
  terms?: readonly { term: string; meaning: string }[];
  related?: readonly PageHelpContent[];
};

export const depositHelp: PageHelpContent = {
  title: "Deposits",
  purpose: "Check and update the lease deposit.",
  steps: [
    "Under Rent & deposit, press Manage deposit or Settle deposit.",
    "Review the required amount, held balance, and recorded activity.",
    "Choose an activity and account, enter the date and amount, then save.",
  ],
  example: "To record money returned to a tenant, choose Deposit refunded and enter the amount actually returned.",
  questions: [
    { question: "Why are some activities missing?", answer: "The message under the button says why. If it says Ask a finance admin, you don't have access." },
    { question: "Does recording a refund send money?", answer: "No. Saving a refund only adds it to the deposit history." },
  ],
  terms: [{ term: "Held balance", meaning: "The deposit amount still held after recorded receipts, returns, and other deposit activity." }],
};

const dashboard: PageHelpContent = {
  title: "Overview",
  purpose: "Get a portfolio overview and find work that needs attention.",
  steps: ["Review the portfolio metrics and Attention items.", "Choose a property and month for the cash-flow view.", "Open a linked item to review its sources."],
  example: "Choose one property and September to review its recorded cash flow for that month.",
  questions: [{ question: "Where do I start?", answer: "Start by adding a property, then add or import units, people, and leases." }, { question: "What does Actual cash flow include?", answer: "It shows recorded ledger activity. It does not include unrecorded expected payments." }],
  terms: [{ term: "Ledger activity", meaning: "Recorded financial entries used to build the cash-flow view." }],
};

const properties: PageHelpContent = {
  title: "Properties",
  purpose: "Find properties and review their linked units and details.",
  steps: ["Use the search and filters to find a property.", "Open the property to see its units and leases.", "Press Add property or Edit, then save."],
  example: "Search for a property name, open it, then review its units.",
  questions: [{ question: "Why is a property missing?", answer: "Check the current search and filters. Your app access also limits which items you can see." }, { question: "How do I add units?", answer: "Use Add unit in the Units list and select its property." }],
};

const propertySetup: PageHelpContent = {
  title: "Property setup",
  purpose: "Work through the setup steps to connect an owner, property, tenant and lease.",
  steps: [
    "Choose the owner, property, and space or unit.",
    "Choose the tenant and lease. Fix any rent setup issues shown.",
    "Finish setup and open the links under Done.",
  ],
  example: "For an existing property, select its owner and unit before choosing the tenant and lease.",
  questions: [
    { question: "Can I use existing details?", answer: "Yes. Choose an existing owner, property, tenant, or lease." },
    { question: "Why can't I continue?", answer: "Complete the selections in the current step and review any rent setup issues shown. Later steps depend on those selections." },
  ],
};

const units: PageHelpContent = {
  title: "Units",
  purpose: "Manage units within properties and review their lease and operating details.",
  steps: ["Search or filter the Units list.", "Open a unit to review its property and related items.", "Press Add unit or Edit, choose the property, and save."],
  example: "Add a unit to an existing property before linking it to a lease.",
  questions: [{ question: "Why can't I change the unit's operating status?", answer: "An active lease locks the unit's operating state in the edit form." }, { question: "Why can't I find a unit?", answer: "Check the search, filters, and property selection before adding another item." }],
};

const people: PageHelpContent = {
  title: "People",
  purpose: "Find and manage tenant, owner, vendor, and staff profiles.",
  steps: ["Choose the relevant people list and use its search or filters.", "Open a person to check their contact details and roles.", "Press Add or Edit, then save."],
  example: "Find an existing tenant before creating a lease for that tenant.",
  questions: [{ question: "Does a staff profile grant sign-in access?", answer: "App access is managed separately in Settings → Access." }, { question: "Why can't I add a person?", answer: "The message under the button says why. If it says Ask a finance admin, you don't have access." }],
  terms: [{ term: "People roles", meaning: "A person's relationship to the app, such as tenant, owner, vendor, or staff. These are separate from sign-in permissions." }],
};

const leases: PageHelpContent = {
  title: "Leases",
  purpose: "Review who rents a unit, the lease dates, and its rent and deposit items.",
  steps: ["Search or filter the Leases list and open a lease.", "Review the tenant, unit, dates, and Rent & deposit section.", "Press End lease, or open Rent & deposit."],
  example: "Open a lease and review its rent and deposit before recording new activity.",
  questions: [{ question: "Where do I record rent payments?", answer: "Use Finance → Rent & collections and open the relevant tenant invoice." }, { question: "Why is an action unavailable?", answer: "The message under the button says why. If it says Ask a finance admin, you don't have access." }],
  related: [depositHelp],
};

const rent: PageHelpContent = {
  title: "Rent & collections",
  purpose: "Review tenant invoices and record rent payments.",
  steps: ["Use the invoice filters to find the tenant and rent period.", "Open the invoice and review its outstanding amount.", "Press Receive payment, enter the payment details, and save."],
  example: "Find the tenant's September invoice before recording the September payment.",
  questions: [
    { question: "Why is rent missing?", answer: "Check the filters and lease billing setup. Rent generation issues appear in finance work when available." },
    { question: "How can I bill a past month in Pilot?", answer: "A Pilot Super Admin can press Create rent bill, select the rental month, then review the rent and management fee for each lease. Select the leases to bill and confirm. Prorated leases can be selected individually." },
    { question: "Can I correct an existing payment?", answer: "Only available correction actions can be used. Review the visible consequences and any blocker before confirming." },
  ],
  terms: [{ term: "Outstanding amount", meaning: "The amount still due on the invoice after recorded payments and adjustments." }],
};

const finance: PageHelpContent = {
  title: "Finance",
  purpose: "Review finance work and open the relevant rent, expense, or owner account items.",
  steps: ["Choose the finance section for the work you need to review.", "Use its filters and open the relevant source.", "Review details, then use an available action and check the saved result."],
  example: "Open Rent & collections to find a tenant invoice, or Expenses to review a property cost.",
  questions: [{ question: "Why don't I see every action?", answer: "The message under the button says why. If it says Ask a finance admin, you don't have access." }, { question: "How do I check a transaction?", answer: "Open its details and review the linked source and recorded history where available." }],
};

const expenses: PageHelpContent = {
  title: "Expenses",
  purpose: "Record and review property expenses and recoverable costs.",
  steps: ["Find the expense with the filters and open it.", "Press Record property expense or Charge to tenant.", "Complete the cost details, submit, and review the resulting status."],
  example: "Record a property repair with the correct property and files.",
  questions: [{ question: "Why isn't an expense approved yet?", answer: "Submitted expenses can require review. Check the status and available review action." }, { question: "How do I correct an expense?", answer: "The message under the button says why. If it says Ask a finance admin, you don't have access." }],
  terms: [{ term: "Recoverable cost", meaning: "A cost recorded for recovery from the responsible tenant or owner." }],
};

const maintenance: PageHelpContent = {
  title: "Maintenance",
  purpose: "Find maintenance work and review its status, assignment, and property or unit.",
  steps: ["Open Repair jobs and search or filter the list.", "Open an item to review its details, assignee, and due date.", "Open the job and check its status after saving changes."],
  example: "Filter open jobs for a property and review who is assigned to the repair.",
  questions: [{ question: "Why isn't my item listed?", answer: "Check the current queue, status, month, and other filters, including archived items." }, { question: "Where do I review repair costs?", answer: "The item shows estimate and actual cost details where recorded. Finance handles the associated expenses." }],
};

const reports: PageHelpContent = {
  title: "Reports",
  purpose: "Choose a report to review items and export the results.",
  steps: ["Choose a report from the directory.", "Set the report's filters and review its results.", "Use an available export action to download the report."],
  example: "Choose Rent collections, set the period, and review the results before exporting.",
  questions: [{ question: "Does the rent roll show past occupancy?", answer: "No. It shows current occupancy and rent, not past items." }, { question: "Where are official owner statements?", answer: "The Reports directory links to saved official owner statements when your access allows it." }],
};

const settings: PageHelpContent = {
  title: "Settings",
  purpose: "Manage app details, appearance, structure, and access where your role allows it.",
  steps: ["Choose the settings section you need.", "Review the current values and make your changes.", "Use Save changes when shown and check the saved status."],
  example: "Open Appearance to review the app theme and branding settings.",
  questions: [{ question: "Are edits saved immediately?", answer: "Sections with a Save changes control keep a draft until you save. Discard removes those unsaved edits." }, { question: "Where is my own profile?", answer: "Open Account to review your staff profile and app access." }],
};

const account: PageHelpContent = {
  title: "Account & profile",
  purpose: "Review your linked staff profile, sign-in identity, and app access.",
  steps: ["Review the profile details and sign-in email.", "Check your role, access, and linked staff profile.", "Use Set or change password if you need email-based password recovery."],
  example: "Check Your access to see whether your account is limited to a branch or assigned work.",
  questions: [{ question: "Can I edit my profile here?", answer: "This page displays your profile. Ask your manager to update or link the staff profile if needed." }, { question: "Why are there two emails?", answer: "Your staff email is saved on your staff profile. Your sign-in email is used to access Nestory." }],
};

const imports: PageHelpContent = {
  title: "Imports",
  purpose: "Upload a CSV, review its rows, and import the ready items.",
  steps: ["Choose the import type and download its template if needed.", "Upload a CSV and check the column matches and row issues.", "Import the ready rows, then review the result and fix blocked rows."],
  example: "Import properties before units, and create the linked units and tenants before importing leases.",
  questions: [{ question: "Are blocked rows imported?", answer: "Only ready rows are imported. Fix the other rows and upload them again." }, { question: "Which files are supported?", answer: "CSV files can be up to 12 MB. Import up to 500 valid rows at a time." }, { question: "How do people imports match and update items?", answer: "Use Person ID when names or emails are shared. Unmatched columns keep saved values. Blank matched email, phone, legal name, tax ID and notes cells erase saved values. A blank party type keeps the saved type; new people default to Individual." }],
  terms: [{ term: "Column matches", meaning: "Match each column in your file to a field." }],
};

const rootHelp: Record<string, PageHelpContent> = {
  overview: dashboard,
  properties,
  units,
  people,
  tenants: people,
  owners: people,
  vendors: people,
  staff: people,
  leases,
  "rent-income": rent,
  finance,
  "bills-expenses": expenses,
  balances: finance,
  "petty-cash": finance,
  ledger: finance,
  maintenance,
  tasks: maintenance,
  "recurring-tasks": maintenance,
  inspections: maintenance,
  "work-orders": maintenance,
  settings,
  account,
  import: imports,
};

export function getPageHelp(pathname: string | null): PageHelpContent | undefined {
  if (!pathname) return undefined;
  if (pathname === "/properties/setup" || pathname === "/properties/setup/") return propertySetup;
  if (pathname === "/reports" || pathname === "/reports/") return reports;
  const root = pathname.split("/")[1];
  return rootHelp[root];
}
