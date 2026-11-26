import { useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Link, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import {
  Activity, ArrowDownToLine, ArrowRight, BookOpen, CalendarDays, Check, CheckCircle2,
  ChevronDown, CircleHelp, Clock3, GraduationCap, LayoutDashboard, LogOut, Menu,
  Monitor, Search, ShieldCheck, Users, Video, X,
} from 'lucide-react';
import {
  getGetCurrentUserQueryKey, getGetDashboardSummaryQueryKey, getGetHrAttendanceReportQueryKey,
  getGetCourseCalendarQueryKey, getGetCourseQueryKey, getHealthCheckQueryKey, getListCourseAttendeesQueryKey, getListCoursesQueryKey,
  getListInstructorCoursesQueryKey, getListMyEnrollmentsQueryKey, getListNotificationsQueryKey,
  getListUsersQueryKey, useCreateCourse, useEnrollInCourse, useGetCourse, useGetCourseCalendar,
  useHealthCheck,
  useGetCurrentUser, useGetDashboardSummary, useGetHrAttendanceReport, useListCourseAttendees,
  useListCourses, useListInstructorCourses, useListMyEnrollments, useListNotifications,
  useListUsers, useLoginUser, useLogoutUser, useMarkAttendance, useRegisterUser,
  useUpdateCourse, useUpdateUserRole, useWithdrawFromCourse,
} from '@workspace/api-client-react';
import type { Attendee, Course, CourseInput, CourseSessionInput, Enrollment, PortalUser, Role } from '@workspace/api-client-react';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });
type Notice = { tone: 'success' | 'error' | 'info'; message: string } | null;

const dateLabel = (date: string) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(date));
const timeLabel = (date: string) => new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(date));
const initials = (name = '') => name.split(/\s+/).map((n) => n[0]).slice(0, 2).join('').toUpperCase();
const homePathForRole = (role: Role) => role === 'hr' ? '/hr' : role === 'instructor' ? '/instructor' : '/dashboard';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';

function NoticeBar({ notice, clear }: { notice: Notice; clear: () => void }) {
  if (!notice) return null;
  return <div role="status" className={`notice ${notice.tone}`}><span>{notice.tone === 'success' ? <CheckCircle2 size={17} /> : <CircleHelp size={17} />}{notice.message}</span><button onClick={clear} aria-label="Dismiss notice"><X size={16} /></button></div>;
}
function QueryState({ loading, error, retry, children }: { loading: boolean; error: unknown; retry: () => void; children: React.ReactNode }) {
  if (loading) return <div className="skeleton-wrap"><div className="skeleton hero-skeleton" /><div className="skeleton-row"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div><div className="skeleton table-skeleton" /></div>;
  if (error) return <div className="empty-state"><div className="empty-icon"><Activity size={22} /></div><h3>We couldn’t load this view</h3><p>{errorText(error)}</p><button className="btn primary" onClick={retry}>Try again</button></div>;
  return <>{children}</>;
}
function Tag({ children, tone = '' }: { children: React.ReactNode; tone?: string }) { return <span className={`tag ${tone}`}>{children}</span>; }
function Button({ children, onClick, disabled, kind = '', type = 'button', title }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; kind?: string; type?: 'button' | 'submit'; title?: string }) {
  return <button type={type} title={title} onClick={onClick} disabled={disabled} className={`btn ${kind}`}>{children}</button>;
}
function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action && <div className="heading-action">{action}</div>}</div>;
}

function CalendarDownload({ courseId, courseName, showNotice }: { courseId: number; courseName: string; showNotice: (notice: Notice) => void }) {
  const cache = useQueryClient();
  const calendar = useGetCourseCalendar(courseId, { query: { queryKey: getGetCourseCalendarQueryKey(courseId), enabled: false } });
  const enrollment = cache.getQueryData<Enrollment[]>(getListMyEnrollmentsQueryKey())?.find((item) => item.courseId === courseId);
  if (enrollment?.status === 'waitlisted') return null;
  return <button className="icon-button" title="Download calendar file" aria-label={`Download calendar for ${courseName}`} onClick={async () => {
    try { const result = await calendar.refetch(); if (!result.data) throw new Error('Calendar is unavailable.'); const url = URL.createObjectURL(new Blob([result.data], { type: 'text/calendar;charset=utf-8' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${courseName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`; anchor.click(); URL.revokeObjectURL(url); showNotice({ tone: 'success', message: 'Calendar file downloaded.' }); }
    catch (e) { showNotice({ tone: 'error', message: errorText(e) }); }
  }}><ArrowDownToLine size={17} /></button>;
}

function AppShell({ user, children, notice, clearNotice, onLogout }: { user: PortalUser; children: React.ReactNode; notice: Notice; clearNotice: () => void; onLogout: () => void }) {
  const [location] = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const health = useHealthCheck({ query: { queryKey: getHealthCheckQueryKey() } });
  const links = [
    { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, roles: ['employee'] },
    { href: '/courses', label: 'Course catalog', icon: BookOpen, roles: ['employee'] },
    { href: '/my-courses', label: 'My learning', icon: GraduationCap, roles: ['employee'] },
    { href: '/instructor', label: 'Instructor studio', icon: CalendarDays, roles: ['instructor'] },
    { href: '/hr', label: 'People & reports', icon: Users, roles: ['hr'] },
  ].filter((item) => item.roles.includes(user.role));
  const homePath = homePathForRole(user.role);
  return <div className="app-frame">
    <aside className={`sidebar ${menuOpen ? 'mobile-open' : ''}`}>
      <Link href={homePath} className="brand-lockup" onClick={() => setMenuOpen(false)}><span className="brand-mark"><GraduationCap size={20} /></span><span><b>Northstar</b><small>LEARNING PORTAL</small></span></Link>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="side-nav">{links.map(({ href, label, icon: Icon }) => <Link key={href} href={href} onClick={() => setMenuOpen(false)} className={`nav-link ${location === href ? 'selected' : ''}`}><Icon size={18} /><span>{label}</span>{href === '/my-courses' && <span className="nav-dot" />}</Link>)}</nav>
      <div className="sidebar-bottom"><div className="help-card"><span className="help-icon"><CircleHelp size={17} /></span><strong>Need a hand?</strong><span>Visit the learning support desk</span><a href="mailto:learning-support@northstar.example">Get support <ArrowRight size={13} /></a></div><button className="profile-row" aria-label="Sign out" title="Sign out" onClick={onLogout}><span className="avatar">{initials(user.name)}</span><span className="profile-copy"><b>{user.name}</b><small>{user.role === 'hr' ? 'People operations' : user.department}</small></span><LogOut size={16} /></button></div>
    </aside>
    {menuOpen && <button className="mobile-scrim" onClick={() => setMenuOpen(false)} aria-label="Close menu" />}
    <main className="main-panel"><header className="topbar"><button className="mobile-menu" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle menu"><Menu size={20} /></button><div className="breadcrumb"><span>Northstar</span><span className="crumb-slash">/</span><b>{links.find((item) => item.href === location)?.label ?? 'Portal'}</b></div><div className="topbar-right"><span className="secure-label" title={health.isError ? 'Service status unavailable' : health.data?.status ?? 'Checking service status'}><ShieldCheck size={15} /> {health.isError ? 'Portal status unavailable' : health.data ? 'Portal operational' : 'Checking portal'}</span><span className="avatar top-avatar">{initials(user.name)}</span></div></header><div className="content"><NoticeBar notice={notice} clear={clearNotice} />{children}</div><footer className="app-footer"><span>Northstar Learning</span><span>Learning that moves us forward</span></footer></main>
  </div>;
}

function Auth({ onNotice }: { onNotice: (notice: Notice) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [location, setLocation] = useLocation();
  const cache = useQueryClient();
  const login = useLoginUser();
  const register = useRegisterUser();
  const pending = login.isPending || register.isPending;
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const success = (result: { user: PortalUser }) => { cache.setQueryData(getGetCurrentUserQueryKey(), result); onNotice({ tone: 'success', message: `Welcome ${result.user.name.split(' ')[0]}. You’re signed in.` }); setLocation(homePathForRole(result.user.role)); };
    if (mode === 'login') login.mutate({ data: { companyEmail: String(values.companyEmail), password: String(values.password) } }, { onSuccess: success, onError: (e) => onNotice({ tone: 'error', message: errorText(e) }) });
    else {
      if (String(values.password).length < 12) { onNotice({ tone: 'error', message: 'Use a password with at least 12 characters.' }); return; }
      register.mutate({ data: { name: String(values.name), companyEmail: String(values.companyEmail), employeeId: String(values.employeeId), department: String(values.department), password: String(values.password) } }, { onSuccess: success, onError: (e) => onNotice({ tone: 'error', message: errorText(e) }) });
    }
  };
  return <div className="auth-page"><div className="auth-art"><Link href="/dashboard" className="brand-lockup"><span className="brand-mark"><GraduationCap size={20} /></span><span><b>Northstar</b><small>LEARNING PORTAL</small></span></Link><div className="art-content"><div className="art-kicker"><span /> A place to grow</div><h1>Make room for<br />what’s <em>next.</em></h1><p>Discover the skills, people, and moments that help you do your best work.</p><div className="art-quote"><div className="quote-line" /><div><b>Learning is a shared journey.</b><span>Find your next step, right here.</span></div></div></div><div className="art-footer">NORTHSTAR · PEOPLE & CULTURE</div><div className="art-grid" /></div><div className="auth-form-side"><div className="auth-form-wrap"><span className="eyebrow">{mode === 'login' ? 'WELCOME BACK' : 'YOUR NEXT CHAPTER'}</span><h2>{mode === 'login' ? 'Sign in to your account' : 'Create your account'}</h2><p className="auth-intro">{mode === 'login' ? 'Your learning home is ready when you are.' : 'A few details and you’re on your way.'}</p><div className="auth-tabs"><button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Sign in</button><button className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Register</button></div>
    <form onSubmit={submit} className="auth-fields">{mode === 'register' && <><label>Full name<input name="name" autoComplete="name" placeholder="Your full name" required /></label><div className="field-pair"><label>Employee ID<input name="employeeId" placeholder="e.g. NS-1042" required /></label><label>Department<input name="department" placeholder="e.g. Design" required /></label></div></>}<label>Company email<input type="email" name="companyEmail" autoComplete="email" placeholder="you@company.com" required /></label><label>Password<input type="password" name="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder={mode === 'register' ? 'At least 12 characters' : 'Enter your password'} minLength={mode === 'register' ? 12 : 1} required /></label><Button kind="primary auth-submit" type="submit" disabled={pending}>{pending ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} <ArrowRight size={17} /></Button></form>
    <p className="auth-security-note"><ShieldCheck size={15} /> Use a unique portal password that is different from your corporate SSO or AD login.</p>{mode === 'register' && <p className="auth-setup-note">The first account becomes the initial HR administrator. Newer accounts start as employees; HR can assign other roles.</p>}<p className="auth-footnote"><ShieldCheck size={15} /> For Northstar employees and learning partners.</p></div></div></div>;
}

function Dashboard({ user, showNotice }: { user: PortalUser; showNotice: (notice: Notice) => void }) {
  const query = useGetDashboardSummary({ query: { queryKey: getGetDashboardSummaryQueryKey() } });
  const notifications = useListNotifications({ query: { queryKey: getListNotificationsQueryKey() } });
  const summary = query.data;
  return <QueryState loading={query.isLoading} error={query.error} retry={() => query.refetch()}>{summary && <><PageHeading eyebrow={`${user.role.toUpperCase()} HOME`} title={`Good ${new Date().getHours() < 12 ? 'morning' : 'afternoon'}, ${user.name.split(' ')[0]}`} description="A clear view of what’s happening in your learning world." action={<div className="today-chip"><CalendarDays size={16} /> {dateLabel(new Date().toISOString())}</div>} />
    <div className="welcome-banner"><div><span className="banner-overline">YOUR NEXT STEP STARTS HERE</span><h2>{user.role === 'hr' ? 'Learning, in focus.' : user.role === 'instructor' ? 'Your classroom is ready.' : 'Curiosity looks good on you.'}</h2><p>{user.role === 'hr' ? 'See participation, completion, and momentum across the organisation.' : user.role === 'instructor' ? 'Keep your sessions moving and your learners on track.' : 'Explore a new skill or pick up where you left off.'}</p><Link className="banner-link" href={user.role === 'hr' ? '/hr' : user.role === 'instructor' ? '/instructor' : '/courses'}>{user.role === 'hr' ? 'View people & reports' : user.role === 'instructor' ? 'Open instructor studio' : 'Explore courses'} <ArrowRight size={15} /></Link></div><div className="banner-graphic"><div className="graphic-orbit orbit-a" /><div className="graphic-orbit orbit-b" /><div className="graphic-core"><GraduationCap size={33} /></div><span className="graphic-label">GROW<br />TOGETHER</span></div></div>
    <div className="metric-grid"><Metric label={user.role === 'hr' ? 'Courses active' : 'Courses available'} value={summary.courseCount} icon={<BookOpen size={18} />} /><Metric label={user.role === 'hr' ? 'Total enrolments' : 'Your enrolments'} value={summary.enrollmentCount} icon={<Users size={18} />} /><Metric label="On waitlist" value={summary.waitlistCount} icon={<Clock3 size={18} />} tone="amber" /><Metric label="Completion rate" value={`${summary.completionPercent}%`} icon={<CheckCircle2 size={18} />} tone="green" /></div>
    <div className="dashboard-columns"><section className="surface-card upcoming-card"><div className="section-head"><div><span className="eyebrow">ON THE CALENDAR</span><h3>Coming up</h3></div><Link href="/courses" className="text-link">Browse all <ArrowRight size={14} /></Link></div>{summary.upcomingCourses.length ? <div className="upcoming-list">{summary.upcomingCourses.slice(0, 5).map((course) => <CourseRow key={course.id} course={course} />)}</div> : <Empty title="No upcoming sessions" text="Your next learning opportunity will show up here." />}</section><section className="surface-card activity-card"><div className="section-head"><div><span className="eyebrow">STAY IN THE LOOP</span><h3>Recent updates</h3></div><span className="live-indicator">LIVE</span></div>{(notifications.data ?? summary.recentNotifications).length ? <div className="notification-list">{(notifications.data ?? summary.recentNotifications).slice(0, 5).map((notice) => <div className="notification-row" key={notice.id}><span className="notification-icon"><Check size={15} /></span><div><b>{notice.title}</b><p>{notice.message}</p><small>{dateLabel(notice.createdAt)} · In-app</small></div></div>)}</div> : <Empty title="All caught up" text="Course updates and confirmations appear here." />}</section></div>
    <section className="bottom-callout"><span className="callout-mark"><BookOpen size={18} /></span><div><b>Small steps add up.</b><span>Browse a course and make time for your next great idea.</span></div><Link href="/courses" className="text-link">Find a course <ArrowRight size={14} /></Link></section></>}</QueryState>;
}
function Metric({ label, value, icon, tone = '' }: { label: string; value: React.ReactNode; icon: React.ReactNode; tone?: string }) { return <div className="metric-card"><span className={`metric-icon ${tone}`}>{icon}</span><span className="metric-label">{label}</span><strong>{value}</strong><span className="metric-caption">Based on current portal data</span></div>; }
function CourseRow({ course }: { course: Course }) {
  const first = course.sessions[0];
  return <div className="upcoming-row"><div className="date-tile"><b>{first ? new Date(first.startsAt).getDate().toString().padStart(2, '0') : '—'}</b><small>{first ? new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(first.startsAt)).toUpperCase() : 'TBD'}</small></div><div className="upcoming-detail"><b>{course.name}</b><span>{first ? `${dateLabel(first.startsAt)} · ${timeLabel(first.startsAt)}` : 'Schedule to be announced'}</span></div><Tag tone={course.deliveryMode === 'virtual' ? 'blue' : ''}>{course.deliveryMode === 'virtual' ? 'Virtual' : 'In person'}</Tag></div>;
}
function Empty({ title, text }: { title: string; text: string }) { return <div className="mini-empty"><span className="empty-mini-icon"><BookOpen size={17} /></span><b>{title}</b><span>{text}</span></div>; }

function Courses({ showNotice }: { showNotice: (notice: Notice) => void }) {
  const [search, setSearch] = useState('');
  const [delivery, setDelivery] = useState('');
  const [department, setDepartment] = useState('');
  const [availability, setAvailability] = useState('all');
  const [detailsId, setDetailsId] = useState<number | null>(null);
  const params = useMemo(() => ({ search: search || undefined, deliveryMode: delivery ? delivery as 'in_person' | 'virtual' : undefined, department: department || undefined, availability: availability as 'all' | 'open' | 'waitlist' }), [search, delivery, department, availability]);
  const courses = useListCourses(params, { query: { queryKey: getListCoursesQueryKey(params) } });
  const enrollment = useEnrollInCourse();
  const cache = useQueryClient();
  const enroll = (course: Course) => enrollment.mutate({ courseId: course.id }, { onSuccess: (result) => { cache.invalidateQueries({ queryKey: getListCoursesQueryKey() }); cache.invalidateQueries({ queryKey: getListMyEnrollmentsQueryKey() }); cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() }); cache.invalidateQueries({ queryKey: getListNotificationsQueryKey() }); showNotice({ tone: 'success', message: result.status === 'waitlisted' ? `You’ve joined the waitlist for ${course.name}. Confirmation is in your portal.` : `You’re enrolled in ${course.name}. Confirmation is in your portal.` }); }, onError: (e) => showNotice({ tone: 'error', message: errorText(e) }) });
  return (
    <>
      <PageHeading eyebrow="LEARN SOMETHING NEW" title="Course catalog" description="Find a session that fits your curiosity and your calendar." action={<span className="catalog-count">{courses.data?.length ?? '—'} courses</span>} />
      <div className="filter-panel">
        <label className="search-field"><Search size={17} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search courses" aria-label="Search courses" /></label>
        <label className="select-field"><span>Delivery</span><select value={delivery} onChange={(e) => setDelivery(e.target.value)}><option value="">All formats</option><option value="in_person">In person</option><option value="virtual">Virtual</option></select><ChevronDown size={14} /></label>
        <label className="select-field"><span>Department</span><input value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Any" aria-label="Filter by department" /></label>
        <label className="select-field"><span>Availability</span><select value={availability} onChange={(e) => setAvailability(e.target.value)}><option value="all">Any availability</option><option value="open">Open seats</option><option value="waitlist">Waitlist</option></select><ChevronDown size={14} /></label>
      </div>
      <QueryState loading={courses.isLoading} error={courses.error} retry={() => courses.refetch()}>
        {courses.data?.length ? (
          <div className="course-grid">{courses.data.map((course) => <CourseCard key={course.id} course={course} onEnroll={() => enroll(course)} onDetails={() => setDetailsId(course.id)} pending={enrollment.isPending} />)}</div>
        ) : (
          <div className="empty-state"><div className="empty-icon"><Search size={22} /></div><h3>No courses match those filters</h3><p>Try a broader search or clear a filter to see more options.</p><Button onClick={() => { setSearch(''); setDelivery(''); setDepartment(''); setAvailability('all'); }}>Clear filters</Button></div>
        )}
      </QueryState>
      {detailsId !== null && <CourseDetails courseId={detailsId} close={() => setDetailsId(null)} />}
    </>
  );
}
function CourseCard({ course, onEnroll, onDetails, pending }: { course: Course; onEnroll: () => void; onDetails: () => void; pending: boolean }) {
  const next = course.sessions[0];
  const status = course.enrollmentStatus;
  const blocked = !course.prerequisitesMet;
  return <article className="course-card">
    <div className="course-card-top">
      <Tag tone={course.deliveryMode === 'virtual' ? 'blue' : 'slate'}>{course.deliveryMode === 'virtual' ? <><Video size={12} /> Virtual</> : <><Monitor size={12} /> In person</>}</Tag>
      <span className={`seat-label ${course.openSeats > 0 ? 'available' : 'full'}`}>{course.openSeats > 0 ? `${course.openSeats} seats left` : `${course.waitlistCount} on waitlist`}</span>
    </div>
    <h3>{course.name}</h3>
    <p className="course-description">{course.description || 'A practical learning session designed to help you build skills you can use right away.'}</p>
    <div className="course-meta">
      <span><CalendarDays size={14} />{next ? `${dateLabel(next.startsAt)} · ${timeLabel(next.startsAt)}` : 'Schedule to be announced'}</span>
      <span><Clock3 size={14} />{course.durationHours} hours</span>
      <span><Users size={14} />{course.instructor}</span>
      <span className="course-location">{course.deliveryMode === 'virtual'
        ? <>{course.meetingLink ? <><Video size={14} /><a href={course.meetingLink} target="_blank" rel="noreferrer">Meeting link</a></> : 'Meeting link to be announced'}</>
        : <><Monitor size={14} />{course.roomName ?? 'Room to be announced'} · room capacity {course.roomCapacity ?? '—'}</>}</span>
    </div>
    {course.prerequisites.length > 0 && <div className={`prereq-note ${blocked ? 'not-met' : ''}`}><span>{blocked ? <CircleHelp size={14} /> : <CheckCircle2 size={14} />}</span><span><b>{blocked ? 'Prerequisite needed' : 'Prerequisites met'}</b><small>{course.prerequisites.map((p) => p.name).join(' · ')}</small></span></div>}
    <div className="course-card-foot">
      <button className="text-action" onClick={onDetails}>Course details</button>
      {status ? <Tag tone={status === 'waitlisted' ? 'amber' : 'green'}>{status === 'waitlisted' ? 'Waitlisted' : status === 'completed' ? 'Completed' : 'Enrolled'}</Tag> : <Button kind="primary small" disabled={pending || blocked} onClick={onEnroll}>{blocked ? 'Prerequisite required' : course.openSeats > 0 ? 'Enroll' : 'Join waitlist'} <ArrowRight size={14} /></Button>}
    </div>
  </article>;
}
function CourseDetails({ courseId, close }: { courseId: number; close: () => void }) {
  const query = useGetCourse(courseId, { query: { queryKey: getGetCourseQueryKey(courseId) } });
  return <div className="modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
    <section className="modal-card detail-modal">
      <div className="modal-head"><div><span className="eyebrow">COURSE OVERVIEW</span><h2>{query.data?.name ?? 'Course details'}</h2></div><button className="icon-button" onClick={close} aria-label="Close details"><X size={18} /></button></div>
      <QueryState loading={query.isLoading} error={query.error} retry={() => query.refetch()}>
        {query.data && <div className="course-detail-content">
          <p>{query.data.description || 'No additional description has been provided.'}</p>
          <div className="detail-grid">
            <div><small>DELIVERY</small><b>{query.data.deliveryMode === 'virtual' ? 'Virtual' : 'In person'}</b></div>
            <div><small>INSTRUCTOR</small><b>{query.data.instructor}</b></div>
            <div><small>DURATION</small><b>{query.data.durationHours} hours</b></div>
            <div><small>SEATS</small><b>{query.data.openSeats > 0 ? `${query.data.openSeats} remaining` : 'Waitlist available'}</b></div>
            {query.data.deliveryMode === 'in_person'
              ? <><div><small>ROOM</small><b>{query.data.roomName ?? 'To be announced'}</b></div><div><small>PHYSICAL ROOM CAPACITY</small><b>{query.data.roomCapacity ?? '—'}</b></div></>
              : <div><small>MEETING LINK</small><b>{query.data.meetingLink ? <a href={query.data.meetingLink} target="_blank" rel="noreferrer">Open meeting details</a> : 'To be announced'}</b></div>}
          </div>
          <h4>Scheduled sessions</h4>
          {query.data.sessions.map((session) => <div className="detail-session" key={session.id}><CalendarDays size={15} /><span>{dateLabel(session.startsAt)}<small>{timeLabel(session.startsAt)} – {timeLabel(session.endsAt)}</small></span></div>)}
          {query.data.prerequisites.length > 0 && <><h4>Prerequisites</h4>{query.data.prerequisites.map((p) => <div key={p.id} className={`detail-prereq ${p.completed ? 'met' : ''}`}><span>{p.completed ? <CheckCircle2 size={15} /> : <CircleHelp size={15} />}</span>{p.name}<Tag tone={p.completed ? 'green' : 'amber'}>{p.completed ? 'Completed' : 'Required'}</Tag></div>)}</>}
        </div>}
      </QueryState>
    </section>
  </div>;
}

function MyCourses({ showNotice }: { showNotice: (notice: Notice) => void }) {
  const query = useListMyEnrollments({ query: { queryKey: getListMyEnrollmentsQueryKey() } });
  const withdraw = useWithdrawFromCourse();
  const cache = useQueryClient();
  const confirmWithdraw = (courseId: number, name: string) => { if (!window.confirm(`Withdraw from “${name}”?`)) return; withdraw.mutate({ courseId }, { onSuccess: () => { cache.invalidateQueries({ queryKey: getListMyEnrollmentsQueryKey() }); cache.invalidateQueries({ queryKey: getListCoursesQueryKey() }); cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() }); cache.invalidateQueries({ queryKey: getListNotificationsQueryKey() }); showNotice({ tone: 'success', message: `You’ve withdrawn from ${name}. Any waitlist promotion will be shown in your portal.` }); }, onError: (e) => showNotice({ tone: 'error', message: errorText(e) }) }); };
  return <><PageHeading eyebrow="YOUR LEARNING PATH" title="My courses" description="Your enrollments, upcoming sessions, and progress in one place." /><QueryState loading={query.isLoading} error={query.error} retry={() => query.refetch()}>{query.data?.length ? <div className="enrollment-stack">{query.data.map((enrollment) => <article key={enrollment.id} className="enrollment-card"><div className="enrollment-main"><div className="enrollment-title"><div><span className="eyebrow">LEARNING PATH</span><h3>{enrollment.courseName}</h3></div><Tag tone={enrollment.completed ? 'green' : enrollment.status === 'waitlisted' ? 'amber' : 'blue'}>{enrollment.completed ? 'Completed' : enrollment.status === 'waitlisted' ? 'Waitlisted' : 'In progress'}</Tag></div><div className="enroll-summary"><span><CalendarDays size={15} />{enrollment.sessions.length} scheduled sessions</span><span><Activity size={15} />{enrollment.attendancePercent}% attendance</span></div>{enrollment.status === 'waitlisted' ? <div className="waitlist-message"><Clock3 size={15} /> You’re on the waitlist. We’ll show any change here.</div> : <div className="progress-block"><div className="progress-label"><span>Attendance progress</span><b className={enrollment.attendancePercent < 75 ? 'below-threshold' : ''}>{enrollment.attendancePercent}% <small>· 75% needed to complete</small></b></div><div className="progress-track"><span className={enrollment.attendancePercent < 75 ? 'low' : ''} style={{ width: `${Math.max(0, Math.min(100, enrollment.attendancePercent))}%` }} /></div></div>}<div className="session-strip">{enrollment.sessions.slice(0, 4).map((session, i) => <div className="session-chip" key={session.id}><span className={`session-bullet ${enrollment.attendancePercent > i * 25 ? 'checked' : ''}`}>{enrollment.attendancePercent > i * 25 && <Check size={10} />}</span><span>{dateLabel(session.startsAt)}<small>{timeLabel(session.startsAt)}</small></span></div>)}</div></div><div className="enrollment-actions"><CalendarDownload courseId={enrollment.courseId} courseName={enrollment.courseName} showNotice={showNotice} />{!enrollment.completed && <Button kind="outline small" disabled={withdraw.isPending} onClick={() => confirmWithdraw(enrollment.courseId, enrollment.courseName)}>Withdraw</Button>}</div></article>)}</div> : <div className="empty-state"><div className="empty-icon"><GraduationCap size={22} /></div><h3>Your learning path starts here</h3><p>Explore the catalog and enroll in a course to see your sessions and attendance progress.</p><Link className="btn primary" href="/courses">Explore courses <ArrowRight size={15} /></Link></div>}</QueryState></>;
}

function Instructor({ showNotice }: { showNotice: (notice: Notice) => void }) {
  const cache = useQueryClient();
  const query = useListInstructorCourses({ query: { queryKey: getListInstructorCoursesQueryKey() } });
  const create = useCreateCourse();
  const update = useUpdateCourse();
  const [editing, setEditing] = useState<Course | null>(null);
  const [scheduleRows, setScheduleRows] = useState<{ start: string; end: string }[]>([{ start: '', end: '' }]);
  const [activeCourse, setActiveCourse] = useState<number | null>(null);
  const attendees = useListCourseAttendees(activeCourse ?? 0, { query: { queryKey: getListCourseAttendeesQueryKey(activeCourse ?? 0), enabled: !!activeCourse } });
  const mark = useMarkAttendance();
  const openForm = (course?: Course) => {
    setScheduleRows(course?.sessions.length ? course.sessions.map((session) => ({ start: new Date(new Date(session.startsAt).getTime() - new Date(session.startsAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16), end: new Date(new Date(session.endsAt).getTime() - new Date(session.endsAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) })) : [{ start: '', end: '' }]);
    setEditing(course ?? ({} as Course));
  };
  const refresh = () => { cache.invalidateQueries({ queryKey: getListInstructorCoursesQueryKey() }); cache.invalidateQueries({ queryKey: getListCoursesQueryKey() }); cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() }); };
  const submitCourse = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const v = Object.fromEntries(new FormData(event.currentTarget).entries());
    const startValues = event.currentTarget.querySelectorAll<HTMLInputElement>('input[name="startsAt"]');
    const endValues = event.currentTarget.querySelectorAll<HTMLInputElement>('input[name="endsAt"]');
    const sessionInputs = Array.from(startValues).map((input, index) => ({ start: input.value, end: endValues[index]?.value ?? '' }));
    if (!sessionInputs.length || sessionInputs.some((session) => !session.start || !session.end || new Date(session.end) <= new Date(session.start))) { showNotice({ tone: 'error', message: 'Each session needs a valid start and end time.' }); return; }
    const sessions: CourseSessionInput[] = sessionInputs.map((session) => ({ startsAt: new Date(session.start).toISOString(), endsAt: new Date(session.end).toISOString() }));
    const payload: CourseInput = { name: String(v.name), description: String(v.description), deliveryMode: String(v.deliveryMode) as 'virtual' | 'in_person', roomName: String(v.roomName) || null, roomCapacity: Number(v.roomCapacity) || null, meetingLink: String(v.meetingLink) || null, maxStudents: Number(v.maxStudents), durationHours: Number(v.durationHours), prerequisiteCourseIds: String(v.prerequisiteCourseIds).split(',').map((n) => Number(n.trim())).filter(Boolean), sessions };
    const finish = () => { refresh(); setEditing(null); showNotice({ tone: 'success', message: `Course ${editing?.id ? 'updated' : 'created'} successfully.` }); };
    if (editing?.id) update.mutate({ courseId: editing.id, data: payload }, { onSuccess: finish, onError: (e) => showNotice({ tone: 'error', message: errorText(e) }) });
    else create.mutate({ data: payload }, { onSuccess: finish, onError: (e) => showNotice({ tone: 'error', message: errorText(e) }) });
  };
  const markAttendance = (sessionId: number, employeeId: number, present: boolean) => mark.mutate({ sessionId, data: { employeeId, present } }, { onSuccess: () => { cache.invalidateQueries({ queryKey: getListCourseAttendeesQueryKey(activeCourse ?? 0) }); cache.invalidateQueries({ queryKey: getGetHrAttendanceReportQueryKey() }); cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() }); showNotice({ tone: 'success', message: 'Attendance saved.' }); }, onError: (e) => showNotice({ tone: 'error', message: errorText(e) }) });
  return <><PageHeading eyebrow="TEACHING TOOLS" title="Instructor studio" description="Review every course and learner roster; manage your own courses and attendance." action={<Button kind="primary" onClick={() => openForm()}><span>＋</span> Create course</Button>} /><QueryState loading={query.isLoading} error={query.error} retry={() => query.refetch()}>{query.data?.length ? <div className="instructor-layout"><div className="instructor-course-list">{query.data.map((c) => <article key={c.id} className={`instructor-course ${activeCourse === c.id ? 'active' : ''}`}><div className="instructor-course-top"><Tag tone={c.deliveryMode === 'virtual' ? 'blue' : ''}>{c.deliveryMode === 'virtual' ? 'Virtual' : 'In person'}</Tag>{c.canManage ? <button className="text-action" onClick={() => openForm(c)}>Edit details</button> : <Tag tone="blue">View only</Tag>}</div><h3>{c.name}</h3><p>{c.description || 'No course description added.'}</p><div className="instructor-course-stats"><span><Users size={14} />{c.enrolledCount} enrolled</span><span><Clock3 size={14} />{c.waitlistCount} waitlisted</span></div><div className="instructor-course-foot"><span>{c.sessions.length} sessions scheduled</span><Button kind="outline small" onClick={() => setActiveCourse(c.id)}>View roster <ArrowRight size={13} /></Button></div></article>)}</div><section className="surface-card roster-panel"><div className="section-head"><div><span className="eyebrow">SESSION ATTENDANCE</span><h3>{query.data.find((c) => c.id === activeCourse)?.name ?? 'Choose a course roster'}</h3></div>{activeCourse && <button className="icon-button" onClick={() => setActiveCourse(null)} aria-label="Close roster"><X size={16} /></button>}</div>{activeCourse ? <QueryState loading={attendees.isLoading} error={attendees.error} retry={() => attendees.refetch()}>{attendees.data?.length ? <AttendanceRoster attendees={attendees.data} courses={query.data ?? []} activeCourse={activeCourse} canMarkAttendance={query.data.find((c) => c.id === activeCourse)?.canManage === true} onMark={markAttendance} pending={mark.isPending} /> : <Empty title="No attendees yet" text="Enrolled learners will appear here." />}</QueryState> : <div className="roster-prompt"><div className="empty-icon"><Users size={21} /></div><h3>Select a course</h3><p>Choose any course to view its learners; attendance controls are available for courses you manage.</p></div>}</section></div> : <div className="empty-state"><div className="empty-icon"><CalendarDays size={22} /></div><h3>No courses scheduled yet</h3><p>Courses created by instructors will appear here, along with their learner rosters.</p><Button kind="primary" onClick={() => openForm()}>Create a course <ArrowRight size={15} /></Button></div>}</QueryState>
    {editing && <div className="modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditing(null); }}><form className="modal-card course-form" onSubmit={submitCourse}><div className="modal-head"><div><span className="eyebrow">{editing.id ? 'COURSE DETAILS' : 'NEW COURSE'}</span><h2>{editing.id ? 'Edit course' : 'Create a course'}</h2></div><button type="button" className="icon-button" onClick={() => setEditing(null)} aria-label="Close"><X size={18} /></button></div><label>Course name<input name="name" defaultValue={editing.name} required placeholder="e.g. Writing for the web" /></label><label>Description<textarea name="description" defaultValue={editing.description} rows={3} placeholder="What will learners take away?" /></label><div className="field-pair"><label>Delivery mode<select name="deliveryMode" defaultValue={editing.deliveryMode ?? 'in_person'}><option value="in_person">In person</option><option value="virtual">Virtual</option></select></label><label>Duration (hours)<input name="durationHours" type="number" min="0.5" step="0.5" defaultValue={editing.durationHours ?? 2} required /></label></div><div className="field-pair"><label>Room<input name="roomName" defaultValue={editing.roomName ?? ''} placeholder="Room or space" /></label><label>Maximum learners<input name="maxStudents" type="number" min="1" defaultValue={editing.maxStudents ?? 16} required /></label></div><label>Meeting link<input name="meetingLink" type="url" defaultValue={editing.meetingLink ?? ''} placeholder="https://…" /></label><label>Room capacity<input name="roomCapacity" type="number" min="1" defaultValue={editing.roomCapacity ?? ''} placeholder="Optional" /></label><label>Prerequisite course IDs<input name="prerequisiteCourseIds" defaultValue={editing.prerequisites?.map((p) => p.id).join(', ') ?? ''} placeholder="Comma-separated IDs, if required" /></label><div className="schedule-title"><span>Scheduled sessions</span><small>Each session has its own start and end time.</small></div>{scheduleRows.map((row, index) => <div className="field-pair session-input-row" key={index}><label>Session {index + 1} starts<input name="startsAt" type="datetime-local" value={row.start} onChange={(e) => setScheduleRows((old) => old.map((item, i) => i === index ? { ...item, start: e.target.value } : item))} required /></label><label>Session ends<input name="endsAt" type="datetime-local" value={row.end} onChange={(e) => setScheduleRows((old) => old.map((item, i) => i === index ? { ...item, end: e.target.value } : item))} required />{scheduleRows.length > 1 && <button type="button" className="remove-session" onClick={() => setScheduleRows((old) => old.filter((_, i) => i !== index))}>Remove session</button>}</label></div>)}<button type="button" className="add-session" onClick={() => setScheduleRows((old) => [...old, { start: '', end: '' }])}>＋ Add another session</button><div className="modal-actions"><Button kind="outline" onClick={() => setEditing(null)}>Cancel</Button><Button type="submit" kind="primary" disabled={create.isPending || update.isPending}>{create.isPending || update.isPending ? 'Saving…' : editing.id ? 'Save course' : 'Create course'}</Button></div></form></div>}
  </>;
}
function AttendanceRoster({ attendees, courses, activeCourse, canMarkAttendance, onMark, pending }: { attendees: Attendee[]; courses: Course[]; activeCourse: number; canMarkAttendance: boolean; onMark: (sessionId: number, employeeId: number, present: boolean) => void; pending: boolean }) {
  const course = courses.find((c) => c.id === activeCourse);
  if (!course) return null;
  return <div className="roster-content"><div className="roster-summary"><span>{attendees.length} learners</span><span>{course.sessions.length} sessions</span>{!canMarkAttendance && <Tag tone="blue">Read only</Tag>}</div>{course.sessions.map((session, index) => <div className="roster-session" key={session.id}><div className="roster-session-heading"><div><span>SESSION {String(index + 1).padStart(2, '0')}</span><b>{dateLabel(session.startsAt)}</b></div><small>{timeLabel(session.startsAt)} – {timeLabel(session.endsAt)}</small></div>{attendees.map((attendee) => { const mark = attendee.attendance.find((a) => a.sessionId === session.id); return <div className="attendee-row" key={attendee.employeeId}><span className="avatar mini-avatar">{initials(attendee.employeeName)}</span><div className="attendee-name"><b>{attendee.employeeName}</b><small>{attendee.department}</small></div><span className="attendee-rate">{attendee.attendancePercent}%</span><button disabled={pending || !canMarkAttendance} onClick={() => onMark(session.id, attendee.employeeId, true)} className={`attendance-button ${mark?.present ? 'present' : ''}`}>Present</button><button disabled={pending || !canMarkAttendance} onClick={() => onMark(session.id, attendee.employeeId, false)} className={`attendance-button ${mark && !mark.present ? 'absent' : ''}`}>Absent</button></div>; })}</div>)}</div>;
}

function HR({ showNotice }: { showNotice: (notice: Notice) => void }) {
  const cache = useQueryClient();
  const users = useListUsers({ query: { queryKey: getListUsersQueryKey() } });
  const report = useGetHrAttendanceReport({ query: { queryKey: getGetHrAttendanceReportQueryKey() } });
  const changeRole = useUpdateUserRole();
  const [tab, setTab] = useState<'people' | 'attendance'>('people');
  const [filter, setFilter] = useState('');
  const filtered = (users.data ?? []).filter((u) => `${u.name} ${u.companyEmail} ${u.department}`.toLowerCase().includes(filter.toLowerCase()));
  const setRole = (user: PortalUser, role: Role) => changeRole.mutate({ userId: user.id, data: { role } }, { onSuccess: () => { cache.invalidateQueries({ queryKey: getListUsersQueryKey() }); cache.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() }); showNotice({ tone: 'success', message: `${user.name}’s role is now ${role}.` }); }, onError: (e) => showNotice({ tone: 'error', message: errorText(e) }) });
  return <><PageHeading eyebrow="PEOPLE OPERATIONS" title="People & reports" description="Understand participation and keep portal access aligned to each role." /><div className="hr-metrics">{report.data && <><Metric label="Learners tracked" value={new Set(report.data.map((r) => r.employeeId)).size} icon={<Users size={18} />} /><Metric label="Course records" value={report.data.length} icon={<BookOpen size={18} />} /><Metric label="Completions" value={report.data.filter((r) => r.completed).length} icon={<CheckCircle2 size={18} />} tone="green" /><Metric label="Below 75% attendance" value={report.data.filter((r) => !r.completed && r.attendancePercent < 75).length} icon={<Activity size={18} />} tone="amber" /></>}</div><div className="tabs-line"><button className={tab === 'people' ? 'active' : ''} onClick={() => setTab('people')}><Users size={16} /> People & roles</button><button className={tab === 'attendance' ? 'active' : ''} onClick={() => setTab('attendance')}><Activity size={16} /> Attendance report</button></div>{tab === 'people' ? <section className="surface-card data-panel"><div className="table-toolbar"><div><h3>Portal users</h3><p>Manage access by assigning a portal role.</p></div><label className="search-field compact"><Search size={16} /><input aria-label="Search people" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search people" /></label></div><QueryState loading={users.isLoading} error={users.error} retry={() => users.refetch()}>{filtered.length ? <div className="table-scroll"><table><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>EMPLOYEE ID</th><th>ROLE</th></tr></thead><tbody>{filtered.map((person) => <tr key={person.id}><td><div className="person-cell"><span className="avatar mini-avatar">{initials(person.name)}</span><span><b>{person.name}</b><small>{person.companyEmail}</small></span></div></td><td>{person.department}</td><td className="mono">{person.employeeId}</td><td><select className="role-select" aria-label={`Role for ${person.name}`} disabled={changeRole.isPending} value={person.role} onChange={(e) => setRole(person, e.target.value as Role)}><option value="employee">Employee</option><option value="instructor">Instructor</option><option value="hr">HR</option></select></td></tr>)}</tbody></table></div> : <Empty title="No people found" text="Try another name, email, or department." />}</QueryState></section> : <section className="surface-card data-panel"><div className="table-toolbar"><div><h3>Attendance & completion</h3><p>Per-course learner participation. Completion is determined by the portal.</p></div><span className="report-note"><ShieldCheck size={15} /> HR view</span></div><QueryState loading={report.isLoading} error={report.error} retry={() => report.refetch()}>{report.data?.length ? <div className="table-scroll"><table><thead><tr><th>EMPLOYEE</th><th>COURSE</th><th>DEPARTMENT</th><th>ATTENDANCE</th><th>COMPLETION</th><th>SESSIONS</th></tr></thead><tbody>{report.data.map((entry) => <tr key={`${entry.employeeId}-${entry.courseId}`}><td><div className="person-cell"><span className="avatar mini-avatar">{initials(entry.employeeName)}</span><span><b>{entry.employeeName}</b><small>{entry.companyEmail}</small></span></div></td><td>{entry.courseName}</td><td>{entry.department}</td><td><div className="table-progress"><span className={entry.attendancePercent < 75 ? 'low' : ''} style={{ width: `${Math.max(0, Math.min(100, entry.attendancePercent))}%` }} /><b className={entry.attendancePercent < 75 ? 'below-threshold' : ''}>{entry.attendancePercent}%</b></div></td><td><Tag tone={entry.completed ? 'green' : entry.attendancePercent < 75 ? 'rose' : 'amber'}>{entry.completed ? 'Complete' : entry.attendancePercent < 75 ? 'Below threshold' : 'In progress'}</Tag></td><td>{entry.attendance.filter((a) => a.present).length} / {entry.attendance.length}</td></tr>)}</tbody></table></div> : <Empty title="No attendance records yet" text="Once employees attend sessions, participation will be reported here." />}</QueryState></section>}</>;
}

function RoleHome({ user, showNotice }: { user: PortalUser; showNotice: (notice: Notice) => void }) {
  if (user.role === 'instructor') return <Instructor showNotice={showNotice} />;
  if (user.role === 'hr') return <HR showNotice={showNotice} />;
  return <Dashboard user={user} showNotice={showNotice} />;
}

function Portal() {
  const userQuery = useGetCurrentUser({ query: { queryKey: getGetCurrentUserQueryKey(), retry: false } });
  const logout = useLogoutUser();
  const cache = useQueryClient();
  const [, setLocation] = useLocation();
  const [notice, setNotice] = useState<Notice>(null);
  const showNotice = (next: Notice) => setNotice(next);
  const currentUser = userQuery.data?.user;
  if (userQuery.isLoading) return <div className="auth-loading"><span className="brand-mark"><GraduationCap size={20} /></span><div className="skeleton loading-bar" /><div className="skeleton loading-bar short" /></div>;
  if (userQuery.isError || !currentUser) return <div className="auth-shell"><NoticeBar notice={notice} clear={() => setNotice(null)} /><Auth onNotice={showNotice} /></div>;
  return <AppShell user={currentUser} notice={notice} clearNotice={() => setNotice(null)} onLogout={() => logout.mutate(undefined, { onSuccess: () => { cache.setQueryData(getGetCurrentUserQueryKey(), undefined); cache.clear(); setLocation('/'); }, onError: (e) => showNotice({ tone: 'error', message: errorText(e) }) })}>
    <Switch>
      <Route path="/" component={() => <RoleHome user={currentUser} showNotice={showNotice} />} />
      <Route path="/dashboard" component={() => currentUser.role === 'employee' ? <Dashboard user={currentUser} showNotice={showNotice} /> : <AccessDenied role={currentUser.role} />} />
      <Route path="/courses" component={() => currentUser.role === 'employee' ? <Courses showNotice={showNotice} /> : <AccessDenied role={currentUser.role} />} />
      <Route path="/my-courses" component={() => currentUser.role === 'employee' ? <MyCourses showNotice={showNotice} /> : <AccessDenied role={currentUser.role} />} />
      <Route path="/instructor" component={() => currentUser.role === 'instructor' ? <Instructor showNotice={showNotice} /> : <AccessDenied role={currentUser.role} />} />
      <Route path="/hr" component={() => currentUser.role === 'hr' ? <HR showNotice={showNotice} /> : <AccessDenied role={currentUser.role} />} />
      <Route component={NotFound} />
    </Switch>
  </AppShell>;
}
function AccessDenied({ role }: { role: Role }) { return <div className="empty-state"><div className="empty-icon"><ShieldCheck size={22} /></div><h3>This area is role restricted</h3><p>Your current portal role doesn’t include access to this workspace.</p><Link className="btn outline" href={homePathForRole(role)}>Return to your workspace</Link></div>; }
function RoutedErrorBoundary({ children }: { children: React.ReactNode }) { const [location] = useLocation(); return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>; }
function App() { return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><RoutedErrorBoundary><Portal /></RoutedErrorBoundary></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>; }
export default App;
