import {
  Contact,
  FolderPlus,
  FolderTree,
  History,
  LayoutDashboard,
  Mail,
  Package,
  PackagePlus,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  UserPlus,
  UserRound,
  Users,
} from "lucide-react";
import { Link, Outlet, useLocation } from "react-router";
import { type Command, CommandMenu } from "@/components/command-menu";
import { Logo } from "@/components/logo";
import { NavUser } from "@/components/nav-user";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MeProvider, useMe } from "@/lib/me";
import { useTheme } from "@/lib/theme";

interface Link_ {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Shown only with this permission. */
  needs?: string;
}

/** Every page of the app, grouped as in the sidebar. */
const SECTIONS: { title: string; links: Link_[] }[] = [
  {
    title: "Overview",
    links: [{ to: "/dashboard", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    title: "Catalog",
    links: [
      { to: "/products", label: "Products", icon: Package, needs: "products.view" },
      { to: "/categories", label: "Categories", icon: FolderTree, needs: "categories.view" },
    ],
  },
  {
    title: "Sales",
    links: [
      { to: "/orders", label: "Orders", icon: ShoppingCart, needs: "orders.view" },
      { to: "/customers", label: "Customers", icon: Contact, needs: "customers.view" },
    ],
  },
  {
    title: "Team",
    links: [
      { to: "/staff", label: "Staff", icon: Users, needs: "staff.view" },
      { to: "/roles", label: "Roles", icon: ShieldCheck, needs: "roles.view" },
      { to: "/activity", label: "Activity log", icon: History, needs: "activity.view" },
    ],
  },
  {
    title: "Demo tools",
    links: [
      { to: "/signup", label: "Sign-up form", icon: UserPlus },
      { to: "/outbox", label: "Outbox", icon: Mail },
    ],
  },
];

/** What ⌘K finds: every page, plus the forms that add something. */
const COMMANDS: (Command & { needs?: string })[] = [
  ...SECTIONS.flatMap((section) =>
    section.links.map((link) => ({ ...link, group: "Pages", keywords: section.title })),
  ),
  {
    to: "/profile",
    label: "Profile",
    icon: UserRound,
    group: "Pages",
    keywords: "me password avatar",
  },
  {
    to: "/products/new",
    label: "New product",
    icon: PackagePlus,
    group: "Create",
    needs: "products.add",
  },
  {
    to: "/categories/new",
    label: "New category",
    icon: FolderPlus,
    group: "Create",
    needs: "categories.add",
  },
  {
    to: "/orders/new",
    label: "New order",
    icon: ShoppingCart,
    group: "Create",
    needs: "orders.add",
  },
  { to: "/roles/new", label: "New role", icon: ShieldCheck, group: "Create", needs: "roles.add" },
  {
    to: "/products/trash",
    label: "Products in the trash",
    icon: Trash2,
    group: "Pages",
    keywords: "deleted restore",
    needs: "products.delete",
  },
];

/** The frame around every page but the login: shadcn's sidebar, and the page beside it. */
export function AppShell() {
  return (
    <MeProvider>
      <TooltipProvider>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset>
            <Header />
            <Outlet />
          </SidebarInset>
        </SidebarProvider>
      </TooltipProvider>
    </MeProvider>
  );
}

function AppSidebar() {
  const { pathname } = useLocation();
  const { me, can } = useMe();
  const { direction } = useTheme();
  // Until the user is read, every link shows: they appear rather than vanish.
  const allowed = (needs?: string) => !needs || !me || can(needs);

  return (
    // At the start of the line: the right in a right-to-left page.
    <Sidebar collapsible="icon" side={direction === "rtl" ? "right" : "left"}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link to="/dashboard" />}>
              <Logo className="h-7! w-auto! shrink-0" />
              <span className="font-heading text-base font-semibold tracking-tight">
                Spectarum Store
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main">
          {SECTIONS.map((section) => {
            const links = section.links.filter((link) => allowed(link.needs));
            if (links.length === 0) return null;
            return (
              <SidebarGroup key={section.title}>
                <SidebarGroupLabel>{section.title}</SidebarGroupLabel>
                <SidebarMenu>
                  {links.map(({ to, label, icon: Icon }) => (
                    <SidebarMenuItem key={to}>
                      <SidebarMenuButton
                        render={<Link to={to} />}
                        isActive={pathname === to || pathname.startsWith(`${to}/`)}
                        tooltip={label}
                      >
                        <Icon />
                        <span>{label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            );
          })}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function Header() {
  const { me, can } = useMe();
  const commands = COMMANDS.filter((command) => !command.needs || !me || can(command.needs));
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
      <SidebarTrigger className="-ms-1" />
      <Separator orientation="vertical" className="me-1 h-4! self-center" />
      <span className="hidden text-sm text-muted-foreground sm:inline">Spectarum Store · demo</span>
      <div className="ms-auto">
        <CommandMenu commands={commands} />
      </div>
    </header>
  );
}
