import SubNav from "@/components/SubNav";

export default function ClientsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SubNav
        label="Clients"
        links={[
          { href: "/owner/clients", label: "Clients" },
          { href: "/owner/clients/jobs", label: "All jobs" },
          { href: "/owner/clients/email", label: "Email" },
        ]}
      />
      {children}
    </>
  );
}
