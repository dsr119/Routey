import SubNav from "@/components/SubNav";

export default function TeamLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SubNav
        label="Team"
        links={[
          { href: "/owner/team", label: "Employees" },
          { href: "/owner/team/crews", label: "Crews" },
          { href: "/owner/team/time", label: "Timesheets" },
          { href: "/owner/team/checklists", label: "Checklists" },
        ]}
      />
      {children}
    </>
  );
}
