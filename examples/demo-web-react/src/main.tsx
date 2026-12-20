import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import "./index.css";
import { AppShell } from "@/components/app-shell";
import { NotFound, RouteError } from "@/components/route-error";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/lib/theme";
import { ActivityLog } from "@/pages/activity";
import { CardPayment } from "@/pages/card-payment";
import { Categories } from "@/pages/categories";
import { CategoryEdit } from "@/pages/category-edit";
import { CategoryNew } from "@/pages/category-new";
import { Customers } from "@/pages/customers";
import { Dashboard } from "@/pages/dashboard";
import { Login } from "@/pages/login";
import { OrderDetail } from "@/pages/order-detail";
import { OrderNew } from "@/pages/order-new";
import { Orders } from "@/pages/orders";
import { Outbox } from "@/pages/outbox";
import { ForgotPassword, ResetPassword } from "@/pages/password-reset";
import { ProductForm } from "@/pages/product-form";
import { Products } from "@/pages/products";
import { ProductsTrash } from "@/pages/products-trash";
import { Profile } from "@/pages/profile";
import { RoleForm } from "@/pages/role-form";
import { Roles } from "@/pages/roles";
import { Signup, Welcome } from "@/pages/signup";
import { Staff } from "@/pages/staff";
import { StaffDetail } from "@/pages/staff-detail";

// The same pages, at the same URLs, as the plain HTML demo (examples/demo-web), and more of
// their own: lists, detail pages, roles, orders, the profile and a dashboard.
const router = createBrowserRouter(
  [
    {
      // A page that throws (or an unknown URL) shows RouteError, not React Router's default.
      errorElement: <RouteError />,
      children: [
        { path: "/", element: <Navigate to="/dashboard" replace /> },
        { path: "/login", element: <Login /> },
        { path: "/forgot-password", element: <ForgotPassword /> },
        { path: "/reset-password", element: <ResetPassword /> },
        { path: "/outbox", element: <Outbox /> },
        // The card form the order page embeds in an iframe: no app shell around it.
        { path: "/embed/card-payment/:id", element: <CardPayment /> },
        {
          // Every other page, beside the sidebar.
          element: <AppShell />,
          children: [
            {
              // A page's error shows beside the sidebar, which keeps working.
              errorElement: <RouteError inline />,
              children: [
                { path: "/dashboard", element: <Dashboard /> },
                { path: "/products", element: <Products /> },
                { path: "/products/trash", element: <ProductsTrash /> },
                { path: "/products/new", element: <ProductForm key="new" /> },
                { path: "/products/:id/edit", element: <ProductForm key="edit" /> },
                { path: "/categories", element: <Categories /> },
                { path: "/categories/new", element: <CategoryNew /> },
                { path: "/categories/:id/edit", element: <CategoryEdit /> },
                { path: "/orders", element: <Orders /> },
                { path: "/orders/new", element: <OrderNew /> },
                { path: "/orders/:id", element: <OrderDetail /> },
                { path: "/customers", element: <Customers /> },
                { path: "/activity", element: <ActivityLog /> },
                { path: "/staff", element: <Staff /> },
                { path: "/staff/:id", element: <StaffDetail /> },
                { path: "/roles", element: <Roles /> },
                { path: "/roles/new", element: <RoleForm key="new" /> },
                { path: "/roles/:id/edit", element: <RoleForm key="edit" /> },
                { path: "/profile", element: <Profile /> },
                { path: "/signup", element: <Signup /> },
                { path: "/welcome", element: <Welcome /> },
                { path: "*", element: <NotFound /> },
              ],
            },
          ],
        },
      ],
    },
  ],
  { basename: "/app" },
);

createRoot(document.getElementById("root") as HTMLElement).render(
  <ThemeProvider>
    <RouterProvider router={router} />
    <Toaster />
  </ThemeProvider>,
);
