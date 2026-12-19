import {
  ChevronsUpDown,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  PilcrowLeft,
  PilcrowRight,
  Sun,
  UserRound,
} from "lucide-react";
import { Link, useNavigate } from "react-router";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { UserAvatar } from "@/components/user-avatar";
import { clearToken, getToken } from "@/lib/api";
import { useMe } from "@/lib/me";
import { type Direction, type Theme, useTheme } from "@/lib/theme";

/** The signed-in user at the foot of the sidebar: a menu with their profile, theme and log out. */
export function NavUser() {
  const { isMobile } = useSidebar();
  const navigate = useNavigate();
  const { me } = useMe();
  const { theme, setTheme, direction, setDirection } = useTheme();

  if (!getToken()) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton render={<Link to="/login" />}>
            <LogIn />
            <span>Go to the login page</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }

  function logOut() {
    clearToken();
    location.assign("/app/login");
  }

  const who = (
    <>
      <UserAvatar
        name={me?.name ?? ""}
        src={me?.avatar_url}
        className="rounded-lg after:rounded-lg *:rounded-lg"
      />
      <div className="grid flex-1 text-start text-sm leading-tight">
        <span className="truncate font-medium">{me?.name ?? "Signed in"}</span>
        <span className="truncate text-xs text-muted-foreground">{me?.email ?? ""}</span>
      </div>
    </>
  );

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
              />
            }
          >
            {who}
            <ChevronsUpDown className="ms-auto size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="min-w-56 rounded-lg"
            side={isMobile ? "bottom" : "inline-end"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel className="p-0 font-normal">
                <div className="flex items-center gap-2 px-1 py-1.5 text-start text-sm text-foreground">
                  {who}
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => navigate("/profile")}>
                <UserRound />
                Profile
                {me?.role && (
                  <span className="ms-auto text-xs text-muted-foreground capitalize">
                    {me.role}
                  </span>
                )}
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Theme</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={theme}
                onValueChange={(value) => setTheme(value as Theme)}
              >
                <DropdownMenuRadioItem value="light">
                  <Sun />
                  Light
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark">
                  <Moon />
                  Dark
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="system">
                  <Monitor />
                  System
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Text direction</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={direction}
                onValueChange={(value) => setDirection(value as Direction)}
              >
                <DropdownMenuRadioItem value="ltr">
                  <PilcrowRight />
                  Left to right
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="rtl">
                  <PilcrowLeft />
                  Right to left
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={logOut}>
              <LogOut />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
