// Lead routing (HANDOFF §9 "Routing rules shown in the Leads inbox"): the enabled routing_rules in `sort` order, first
// match wins; when no rule matches (or a matching rule's team can't be resolved) the form's default routing from the
// registry applies. Rule matching and the defaults are pure functions (unit-tested); `routeLead` resolves teams and
// round-robin members inside the submission's transaction.
import 'server-only';
import { and, asc, eq, sql } from 'drizzle-orm';
import { CAPTURE_FORMS, type CaptureFormKey } from '@/lib/capture-forms';
import { DIASPORA_TOPIC } from '@/lib/capture-options';
import {
  teamMembers,
  teams,
  users,
  type ProjectStatus,
  type RoutingAction,
  type RoutingCondition,
} from '@/server/db/schema';
import type { Tx } from './db';

/** What routing looks at. */
export type LeadFacts = {
  form: CaptureFormKey;
  /** Path + query where it was submitted (any locale). */
  page: string | null;
  phoneE164: string | null;
  projectId: string | null;
  projectStatus: ProjectStatus | null;
  /** The project's sales team (projects.sales_team_id). */
  projectTeamId: string | null;
  /** About → Book a meeting topic key. */
  topic: string | null;
};

export type Rule = { id: number; name: string; condition: RoutingCondition; action: RoutingAction };

const SELLING: ProjectStatus[] = ['under_construction', 'ready_to_move'];

/** "/am/diaspora?x" → "/diaspora". */
export function routePath(page: string): string {
  const path = page.split(/[?#]/)[0] || '/';
  return path === '/am' ? '/' : path.startsWith('/am/') ? path.slice(3) : path;
}

/** One routing condition against a lead. No keys = matches every lead. */
export function matchesCondition(cond: RoutingCondition, f: LeadFacts): boolean {
  if (cond.exceptForms?.includes(f.form)) return false;
  const tests: boolean[] = [];
  if (cond.forms?.length) tests.push(cond.forms.includes(f.form));
  if (cond.page) {
    const want = routePath(cond.page);
    const path = f.page ? routePath(f.page) : null;
    tests.push(path !== null && (path === want || path.startsWith(want.endsWith('/') ? want : `${want}/`)));
  }
  if (cond.phoneOutside) tests.push(f.phoneE164 !== null && !f.phoneE164.startsWith(cond.phoneOutside));
  if (cond.projectId) tests.push(f.projectId === cond.projectId);
  if (cond.projectStatuses?.length)
    tests.push(f.projectStatus !== null && cond.projectStatuses.includes(f.projectStatus));
  if (cond.topics?.length) tests.push(f.topic !== null && cond.topics.includes(f.topic));
  if (!tests.length) return true;
  return cond.match === 'any' ? tests.some(Boolean) : tests.every(Boolean);
}

/** Where a lead goes, before teams and people are resolved. */
export type RouteTarget =
  | { kind: 'team'; teamId: string; userId?: string }
  | { kind: 'round_robin'; teamId: string }
  | { kind: 'team_kind'; teamKind: 'nurture' | 'diaspora' }
  | { kind: 'unassigned' };

/** A rule's action as a target (null = can't be resolved for this lead, e.g. the project has no sales team). */
export function ruleTarget(action: RoutingAction, f: LeadFacts): RouteTarget | null {
  const teamId = action.teamFromProject ? f.projectTeamId : action.teamId;
  switch (action.mode) {
    case 'round_robin':
      return teamId ? { kind: 'round_robin', teamId } : null;
    case 'nurture':
      return teamId ? { kind: 'team', teamId } : { kind: 'team_kind', teamKind: 'nurture' };
    case 'fixed':
      if (teamId) return { kind: 'team', teamId, ...(action.userId && { userId: action.userId }) };
      return null;
    default:
      return null;
  }
}

/**
 * The form's default routing (src/lib/capture-forms.ts) when no rule applies:
 * - project_team: coming-soon and sold-out projects → nurture (HANDOFF §9 Projects row); otherwise round-robin in the
 *   project's sales team; no team → unassigned.
 * - sales: unassigned, for a sales manager to assign (they are notified). About → Book a meeting with the diaspora
 *   topic → Diaspora desk.
 * - nurture / diaspora: that desk. Anything else: unassigned.
 */
export function defaultTarget(f: LeadFacts): RouteTarget {
  const routing = CAPTURE_FORMS[f.form].routing;
  switch (routing) {
    case 'project_team':
      if (f.projectStatus && !SELLING.includes(f.projectStatus)) return { kind: 'team_kind', teamKind: 'nurture' };
      return f.projectTeamId ? { kind: 'round_robin', teamId: f.projectTeamId } : { kind: 'unassigned' };
    case 'sales':
      return f.form === 'meeting' && f.topic === DIASPORA_TOPIC
        ? { kind: 'team_kind', teamKind: 'diaspora' }
        : { kind: 'unassigned' };
    case 'nurture':
    case 'diaspora':
      return { kind: 'team_kind', teamKind: routing };
    default:
      return { kind: 'unassigned' };
  }
}

/** Candidate targets in order: every matching rule (first wins once it resolves), then the default. */
export function routeCandidates(rules: Rule[], f: LeadFacts): { target: RouteTarget; via: string; ruleId?: number }[] {
  const out: { target: RouteTarget; via: string; ruleId?: number }[] = [];
  for (const rule of rules) {
    if (!matchesCondition(rule.condition, f)) continue;
    const target = ruleTarget(rule.action, f);
    if (target) out.push({ target, via: rule.name, ruleId: rule.id });
  }
  out.push({ target: defaultTarget(f), via: `Default routing: ${CAPTURE_FORMS[f.form].routing}` });
  return out;
}

export type Assignment = {
  userId: string | null;
  teamId: string | null;
  /** The rule name or "Default routing: …" (recorded on the activity and the audit event). */
  via: string;
  ruleId: number | null;
};

/** Next member of a team, advancing teams.rr_cursor atomically (row lock until the transaction commits). */
async function nextMember(tx: Tx, teamId: string): Promise<string | null> {
  const members = await tx
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(and(eq(teamMembers.teamId, teamId), eq(users.active, true), eq(users.banned, false)))
    .orderBy(asc(teamMembers.sort), asc(teamMembers.userId));
  if (!members.length) return null;
  await tx.execute(sql`update ${teams} set rr_cursor = last_insert_id(rr_cursor + 1) where id = ${teamId}`);
  const [rows] = (await tx.execute(sql`select last_insert_id() as v`)) as unknown as [{ v: number | string }[]];
  const cursor = Number(rows[0]!.v);
  return members[(cursor - 1) % members.length]!.userId;
}

/** Resolves the first candidate whose team exists. Falls back to unassigned. */
export async function routeLead(tx: Tx, rules: Rule[], f: LeadFacts): Promise<Assignment> {
  for (const { target, via, ruleId } of routeCandidates(rules, f)) {
    const base = { via, ruleId: ruleId ?? null };
    if (target.kind === 'unassigned') return { userId: null, teamId: null, ...base };
    if (target.kind === 'team_kind') {
      const [team] = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.kind, target.teamKind))
        .orderBy(asc(teams.id))
        .limit(1);
      if (team) return { userId: null, teamId: team.id, ...base };
      continue;
    }
    const [team] = await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, target.teamId)).limit(1);
    if (!team) continue;
    if (target.kind === 'round_robin') return { userId: await nextMember(tx, team.id), teamId: team.id, ...base };
    let userId: string | null = null;
    if (target.userId) {
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, target.userId), eq(users.active, true)))
        .limit(1);
      userId = user?.id ?? null;
    }
    return { userId, teamId: team.id, ...base };
  }
  return { userId: null, teamId: null, via: 'Unassigned', ruleId: null };
}
