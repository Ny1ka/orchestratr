import { describe, expect, it } from "vitest";
import { closingIssueNumbers, issueColumn, issueFromApi, issuesInReview, milestoneFromApi, orderMilestones, pullFromApi } from "../src";

const apiIssue = {
  number: 12,
  title: "Drift feels floaty",
  state: "open",
  state_reason: null,
  html_url: "https://github.com/ny1ka/skyrun/issues/12",
  user: { login: "nia", avatar_url: "https://avatars.example/nia" },
  assignees: [{ login: "omar", avatar_url: null }],
  labels: [{ name: "feel", color: "ff8800" }, "bare-string-label"],
  milestone: { number: 2, title: "Stage 0" },
  comments: 3,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  closed_at: null,
};

describe("GitHub rows", () => {
  it("reads an issue, and leaves pull requests (which the issues API also lists) to pullFromApi", () => {
    expect(issueFromApi(apiIssue)).toEqual({
      number: 12,
      title: "Drift feels floaty",
      state: "open",
      state_reason: null,
      html_url: "https://github.com/ny1ka/skyrun/issues/12",
      author_login: "nia",
      assignees: [{ login: "omar", avatar_url: null }],
      labels: [{ name: "feel", color: "ff8800" }],
      milestone_number: 2,
      comments: 3,
      created_at: "2026-12-01T10:00:00Z",
      updated_at: "2026-12-02T10:00:00Z",
      closed_at: null,
    });
    expect(issueFromApi({ ...apiIssue, pull_request: { merged_at: null } })).toBeNull();
    expect(issueFromApi({ title: "no number" })).toBeNull();
  });

  it("reads a pull request from the issues API or a webhook, with the issues it closes", () => {
    const listed = pullFromApi({ ...apiIssue, number: 20, title: "Tighter drift", body: "Fixes #12, closes ny1ka/skyrun#7 and resolves other/repo#9", pull_request: { merged_at: null }, draft: true }, "Ny1ka/Skyrun");
    expect(listed).toMatchObject({ number: 20, state: "open", merged: false, draft: true, closes: [7, 12] });
    const hooked = pullFromApi({ number: 21, title: "Fix #3: camera", state: "closed", merged: true, body: null, head: { ref: "orx/3-camera" } });
    expect(hooked).toMatchObject({ merged: true, state: "closed", closes: [3] });
    expect(pullFromApi(apiIssue)).toBeNull();
  });

  it("reads a milestone", () => {
    expect(milestoneFromApi({ number: 2, title: "Stage 0: Feel lab", state: "open", due_on: "2027-01-10T08:00:00Z", open_issues: 4, closed_issues: 6, html_url: "u", updated_at: "t" })).toMatchObject({
      number: 2,
      title: "Stage 0: Feel lab",
      due_on: "2027-01-10T08:00:00Z",
      open_issues: 4,
      closed_issues: 6,
    });
  });

  it("finds closing keywords only where GitHub would", () => {
    expect(closingIssueNumbers("fixes #1\nFIXED: #2\nclose #3\nresolved #4 and refs #5")).toEqual([1, 2, 3, 4]);
    expect(closingIssueNumbers("see #8, prefix#9, fixes#10")).toEqual([]);
    expect(closingIssueNumbers(null)).toEqual([]);
  });
});

describe("issue columns", () => {
  const context = { inReview: issuesInReview([{ state: "open", closes: [3] }, { state: "closed", closes: [4] }]), claimed: new Set([5]) };
  const issue = (number: number, state: "open" | "closed" = "open", assignees: { login: string; avatar_url: null }[] = []) => ({ number, state, assignees });

  it("reads closed, in review, in progress and to do from GitHub", () => {
    expect(issueColumn(issue(1, "closed"), context)).toBe("done");
    expect(issueColumn(issue(3), context)).toBe("in_review");
    expect(issueColumn(issue(4), context)).toBe("todo");
    expect(issueColumn(issue(5), context)).toBe("in_progress");
    expect(issueColumn(issue(6, "open", [{ login: "omar", avatar_url: null }]), context)).toBe("in_progress");
    expect(issueColumn(issue(3, "closed"), context)).toBe("done");
  });

  it("orders milestones by due date, undated last", () => {
    const ordered = orderMilestones([
      { number: 1, due_on: null },
      { number: 2, due_on: "2027-02-01T00:00:00Z" },
      { number: 3, due_on: "2027-01-01T00:00:00Z" },
      { number: 4, due_on: null },
    ]);
    expect(ordered.map((milestone) => milestone.number)).toEqual([3, 2, 1, 4]);
  });
});
