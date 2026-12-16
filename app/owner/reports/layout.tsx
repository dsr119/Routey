import SubNav from "@/components/SubNav";

export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SubNav
        label="Reports"
        links={[
          { href: "/owner/reports", label: "Day report" },
          { href: "/owner/reports/expenses", label: "Expenses" },
        ]}
      />
      {children}
    </>
  );
}
