import { createBrowserRouter, RouterProvider, NavLink, Outlet } from 'react-router';
import { useState, useEffect } from 'react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  useIsMobile,
} from '@databricks/appkit-ui/react';
import { Menu } from 'lucide-react';
import { LakebasePage } from './pages/lakebase/LakebasePage';

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
    isActive
      ? 'bg-primary text-primary-foreground'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
  }`;

const mobileNavLinkClass = ({ isActive }: { isActive: boolean }) =>
  `block px-3 py-2 rounded-md text-sm font-medium transition-colors ${
    isActive
      ? 'bg-primary text-primary-foreground'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
  }`;

type NavLinkClassFn = (props: { isActive: boolean }) => string;

function NavLinks({ className, linkClass, onClick }: { className?: string; linkClass: NavLinkClassFn; onClick?: () => void }) {
  return (
    <nav className={className}>
      <NavLink to="/" end className={linkClass} onClick={onClick}>
        Home
      </NavLink>
      <NavLink to="/review-workbench" className={linkClass} onClick={onClick}>
        Care Review
      </NavLink>
    </nav>
  );
}

function Layout() {
  const isMobile = useIsMobile();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Close mobile nav when viewport crosses to desktop
  useEffect(() => {
    if (!isMobile) setMobileNavOpen(false);
  }, [isMobile]);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="border-b border-border/70 bg-[linear-gradient(120deg,rgba(255,54,33,0.10),transparent_42%),linear-gradient(180deg,rgba(11,32,38,0.96),rgba(11,32,38,0.88))] px-4 md:px-6 py-4 flex items-center gap-4 text-white">
        <div>
          <p className="text-[0.68rem] uppercase tracking-[0.22em] text-white/70">Health planning workspace</p>
          <h1 className="text-lg font-semibold text-white">Facility Care Insights</h1>
        </div>
        {/* Desktop nav — hidden below md breakpoint */}
        <NavLinks className="hidden md:flex gap-1" linkClass={navLinkClass} />
        {/* Mobile nav — visible below md breakpoint */}
        <div className="ml-auto md:hidden">
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <Button variant="ghost" size="icon" onClick={() => setMobileNavOpen(true)}>
              <Menu className="h-5 w-5" />
              <span className="sr-only">Open navigation</span>
            </Button>
            <SheetContent side="left">
              <SheetHeader>
                <SheetTitle>Navigation</SheetTitle>
              </SheetHeader>
              <NavLinks className="flex flex-col gap-1" linkClass={mobileNavLinkClass} onClick={() => setMobileNavOpen(false)} />
            </SheetContent>
          </Sheet>
        </div>
      </header>

      <main className="flex-1 p-4 md:p-6">
        <Outlet />
      </main>
    </div>
  );
}

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/review-workbench', element: <LakebasePage /> },
    ],
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}

function HomePage() {
  return (
    <div className="mx-auto mt-8 flex w-full max-w-6xl flex-col gap-6">
      <section className="grid gap-6 rounded-[2rem] border border-border/70 bg-[radial-gradient(circle_at_top_left,rgba(255,54,33,0.18),transparent_32%),linear-gradient(180deg,rgba(249,247,244,0.95),rgba(255,255,255,0.98))] p-8 shadow-[0_24px_80px_rgba(11,32,38,0.08)] lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          <div className="inline-flex rounded-full border border-[#ffb4aa] bg-white/70 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-[#ff3621]">
            Thoughtful care review
          </div>
          <div className="space-y-3">
            <h2 className="max-w-3xl text-4xl font-semibold tracking-tight text-[#0b2026] md:text-5xl">
              Understand care access across India with clear, human-friendly insights.
            </h2>
            <p className="max-w-2xl text-base leading-7 text-slate-600">
              Explore facilities by service area and region, compare confidence levels, and capture review notes in one place. The experience is designed for planning conversations, not technical workflows.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <NavLink to="/review-workbench">
              <Button className="bg-[#ff3621] text-white hover:bg-[#e52c18]">Open care review</Button>
            </NavLink>
            <a href="https://developers.databricks.com/templates/app-with-lakebase" target="_blank" rel="noreferrer">
              <Button variant="outline" className="border-[#0b2026]/15 bg-white/70 text-[#0b2026] hover:bg-[#eeede9]">
                Learn more
              </Button>
            </a>
          </div>
        </div>

        <Card className="border-none bg-[#0b2026] text-white shadow-none">
          <CardHeader>
            <CardTitle className="text-white">What you can do</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-white/80">
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-white/50">Quick focus</p>
              <p className="mt-1 text-base text-white">Choose a service area and region to see where confidence is highest.</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-white/50">Evidence at a glance</p>
              <p className="mt-1 text-base text-white">Each facility includes supporting references so teams can make informed decisions together.</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-white/50">Shared decisions</p>
              <p className="mt-1 text-base text-white">Add reviewer notes without losing the original context behind each recommendation.</p>
            </div>
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        <Card className="border-border/70 bg-white/90 shadow-sm">
          <CardHeader>
            <CardTitle>Simple experience</CardTitle>
          </CardHeader>
          <CardContent className="text-sm leading-6 text-slate-600">
            A clean interface keeps focus on planning priorities while background services keep information up to date.
          </CardContent>
        </Card>
        <Card className="border-border/70 bg-white/90 shadow-sm">
          <CardHeader>
            <CardTitle>Confidence-led ranking</CardTitle>
          </CardHeader>
          <CardContent className="text-sm leading-6 text-slate-600">
            Facilities are organized by confidence so teams can quickly discuss what looks strong, uncertain, or needs follow-up.
          </CardContent>
        </Card>
        <Card className="border-border/70 bg-white/90 shadow-sm">
          <CardHeader>
            <CardTitle>Designed for collaboration</CardTitle>
          </CardHeader>
          <CardContent className="text-sm leading-6 text-slate-600">
            Notes, review signals, and supporting references stay together so planning, operations, and leadership can align faster.
          </CardContent>
        </Card>
      </section>
      </div>
  );
}
