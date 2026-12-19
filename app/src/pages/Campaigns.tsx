import { useCrm } from "@/lib/crm";
import { fmtNum } from "@/lib/format";
import { Empty, PageHeader } from "@/ui";

export default function Campaigns() {
  const contacts = useCrm((s) => s.contacts);
  const withEmail = contacts.filter((c) => c.email).length;
  return (
    <>
      <PageHeader title="Campaigns" sub="Email the people in your Directory, filtered by status, company or location." />
      <div className="clay">
        <Empty title="Campaign sending is coming soon">
          {fmtNum(withEmail)} of your {fmtNum(contacts.length)} contacts have an email address and will be ready to reach when it arrives.
        </Empty>
      </div>
    </>
  );
}
