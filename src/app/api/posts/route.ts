import { NextResponse } from "next/server";
import { citySlugSchema, postCreateRequestSchema } from "@/features/posts/schema";
import { readJsonBody } from "@/lib/server/json-body";
import { enforceRateLimit } from "@/lib/rate-limit";
import { enforceSameOrigin } from "@/lib/server/origin";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const MAX_REQUEST_BYTES = 16 * 1024;

type HelpfulSummary = { count: number; marked: boolean };
type VoteSummary = { score: number; myVote: number };

type PollSummary = {
  id: string;
  post_id: string;
  question: string;
  created_at: string;
  expires_at: string;
  options: Array<{ id: string; text: string }>;
};

async function loadVoteSummaries(
  supabase: Awaited<ReturnType<typeof getSupabaseServerClient>>,
  postIds: string[],
): Promise<Record<string, VoteSummary>> {
  const summaries: Record<string, VoteSummary> = {};
  if (postIds.length === 0) return summaries;

  const { data, error } = await supabase.rpc("get_post_vote_summaries", { p_post_ids: postIds });
  if (error) {
    console.warn("Vote summary lookup failed:", error.message);
    return summaries;
  }

  for (const row of (data ?? []) as Array<{ post_id: string; score: number | string; my_vote: number | string }>) {
    summaries[String(row.post_id)] = {
      score: Number(row.score ?? 0),
      myVote: Number(row.my_vote ?? 0),
    };
  }
  return summaries;
}

async function loadPollSummaries(
  supabase: Awaited<ReturnType<typeof getSupabaseServerClient>>,
  postIds: string[],
): Promise<Record<string, PollSummary | null>> {
  const summaries: Record<string, PollSummary | null> = {};
  if (postIds.length === 0) return summaries;

  const { data: polls, error: pollsError } = await supabase
    .from("polls")
    .select("id, post_id, question, created_at, expires_at")
    .in("post_id", postIds);
  if (pollsError) {
    console.warn("Poll summary lookup failed:", pollsError.message);
    return summaries;
  }

  const pollIds = (polls ?? []).map((p) => String(p.id));
  const optionsByPoll = new Map<string, Array<{ id: string; text: string }>>();
  if (pollIds.length > 0) {
    const { data: options, error: optionsError } = await supabase
      .from("poll_options")
      .select("id, poll_id, text")
      .in("poll_id", pollIds);
    if (!optionsError) {
      for (const option of (options ?? []) as Array<{ id: string; poll_id: string; text: string }>) {
        const key = String(option.poll_id);
        const list = optionsByPoll.get(key) ?? [];
        list.push({ id: String(option.id), text: String(option.text) });
        optionsByPoll.set(key, list);
      }
    }
  }

  for (const poll of polls ?? []) {
    const pollId = String(poll.id);
    summaries[String(poll.post_id)] = {
      id: pollId,
      post_id: String(poll.post_id),
      question: String(poll.question),
      created_at: String(poll.created_at),
      expires_at: String(poll.expires_at),
      options: optionsByPoll.get(pollId) ?? [],
    };
  }

  return summaries;
}

async function loadCommentCounts(
  supabase: Awaited<ReturnType<typeof getSupabaseServerClient>>,
  postIds: string[],
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  if (postIds.length === 0) return counts;

  const { data, error } = await supabase
    .from("post_comments_public")
    .select("post_id")
    .in("post_id", postIds);

  if (error) {
    console.warn("Comment count lookup failed:", error.message);
    return counts;
  }

  for (const row of (data ?? []) as Array<{ post_id: string }>) {
    const key = String(row.post_id);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

async function loadHelpfulSummaries(
  supabase: Awaited<ReturnType<typeof getSupabaseServerClient>>,
  postIds: string[],
): Promise<Record<string, HelpfulSummary>> {
  if (postIds.length === 0) return {};
  try {
    const { data, error } = await supabase.rpc("get_post_helpful_summaries", { p_post_ids: postIds });
    if (error) {
      console.warn("Helpful summary lookup failed:", error.message);
      return {};
    }
    const rows = (data ?? []) as Array<{
      post_id: string;
      helpful_count: number | string;
      marked: boolean;
    }>;
    const summaries: Record<string, HelpfulSummary> = {};
    for (const row of rows) {
      summaries[row.post_id] = {
        count: Number(row.helpful_count ?? 0),
        marked: Boolean(row.marked),
      };
    }
    return summaries;
  } catch (error) {
    console.warn("Helpful summary lookup unavailable:", error);
    return {};
  }
}


export async function GET(request: Request) {
  const city = new URL(request.url).searchParams.get("city");
  const author = new URL(request.url).searchParams.get("author");
  if (city) {
    const parsedCity = citySlugSchema.safeParse(city);
    if (!parsedCity.success) {
      return NextResponse.json({ error: "Choose a valid topic." }, { status: 400 });
    }
  }

  try {
    const supabase = await getSupabaseServerClient();
    const { data: userResult } = await supabase.auth.getUser();
    const currentUserId = userResult?.user?.id ?? null;

    // 1. Try querying `posts` with anon_id & author_id
    let queryWithAnon = supabase
      .from("posts")
      .select("id, city_slug, author_id, anon_id, tag, title, body, alert_type, image_paths, created_at, updated_at")
      .order("created_at", { ascending: false });
    if (city) queryWithAnon = queryWithAnon.eq("city_slug", city);
    if (author) queryWithAnon = queryWithAnon.eq("anon_id", author);

    const { data: postsData, error: postsError } = await queryWithAnon;

    if (!postsError && postsData) {
      const ids = postsData.map((p) => p.id);
      const [helpful, pollSummaries, voteSummaries, commentCounts] = await Promise.all([
        loadHelpfulSummaries(supabase, ids),
        loadPollSummaries(supabase, ids),
        loadVoteSummaries(supabase, ids),
        loadCommentCounts(supabase, ids),
      ]);
      const posts = postsData.map(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (p: any) => ({
        ...p,
        mine: Boolean(currentUserId && (p.author_id === currentUserId || p.anon_id === currentUserId)),
        helpful_count: helpful[p.id]?.count ?? 0,
        helpful_marked: helpful[p.id]?.marked ?? false,
        alert_type: (p as { alert_type?: string | null }).alert_type ?? null,
        poll: pollSummaries[p.id] ?? null,
        votes: voteSummaries[p.id]?.score ?? 0,
        user_vote: voteSummaries[p.id]?.myVote ?? 0,
        comment_count: commentCounts[p.id] ?? 0,
      }));
      return NextResponse.json({ posts });
    }

    // 2. If anon_id or posts table query failed, fallback to `posts_public` view
    console.warn("Direct posts query failed, falling back to posts_public:", postsError?.message);
    let fallbackQuery = supabase
      .from("posts_public")
      .select("id, city_slug, tag, title, body, image_paths, created_at, updated_at, author, author_username")
      .order("created_at", { ascending: false });
    if (city) fallbackQuery = fallbackQuery.eq("city_slug", city);

    const { data: fallbackData, error: fallbackError } = await fallbackQuery;
    if (!fallbackError && fallbackData) {
      const ids = fallbackData.map((p) => p.id);
      const [helpful, voteSummaries, commentCounts] = await Promise.all([
        loadHelpfulSummaries(supabase, ids),
        loadVoteSummaries(supabase, ids),
        loadCommentCounts(supabase, ids),
      ]);
      return NextResponse.json({
        posts: fallbackData.map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (p: any) => ({
            ...p,
            helpful_count: helpful[p.id]?.count ?? 0,
            helpful_marked: helpful[p.id]?.marked ?? false,
            votes: voteSummaries[p.id]?.score ?? 0,
            user_vote: voteSummaries[p.id]?.myVote ?? 0,
            comment_count: commentCounts[p.id] ?? 0,
          }),
        ),
      });
    }

    // 3. Fallback to selecting standard columns from `posts`
    let basicQuery = supabase
      .from("posts")
      .select("id, city_slug, tag, title, body, created_at, updated_at")
      .order("created_at", { ascending: false });
    if (city) basicQuery = basicQuery.eq("city_slug", city);

    const { data: basicData, error: basicError } = await basicQuery;
    if (!basicError && basicData) {
      const ids = basicData.map((p) => p.id);
      const [helpful, voteSummaries, commentCounts] = await Promise.all([
        loadHelpfulSummaries(supabase, ids),
        loadVoteSummaries(supabase, ids),
        loadCommentCounts(supabase, ids),
      ]);
      return NextResponse.json({
        posts: basicData.map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (p: any) => ({
            ...p,
            image_paths: [],
            helpful_count: helpful[p.id]?.count ?? 0,
            helpful_marked: helpful[p.id]?.marked ?? false,
            votes: voteSummaries[p.id]?.score ?? 0,
            user_vote: voteSummaries[p.id]?.myVote ?? 0,
            comment_count: commentCounts[p.id] ?? 0,
          }),
        ),
      });
    }

    console.error("All post queries failed:", postsError?.message, fallbackError?.message, basicError?.message);
    return NextResponse.json({ error: "Could not load posts from Supabase. Please try again." }, { status: 502 });
  } catch (error) {
    console.error("Supabase post list is unavailable:", error);
    return NextResponse.json({ error: "Supabase is not available. Check server configuration and try again." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const originError = enforceSameOrigin(request);
  if (originError) return originError;

  const payload = await readJsonBody(request, MAX_REQUEST_BYTES);
  if (!payload.ok) return NextResponse.json({ error: payload.error }, { status: payload.status });

  const parsed = postCreateRequestSchema.safeParse(payload.value);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((issue) => issue.message).join(" ") },
      { status: 400 },
    );
  }

  try {
    const supabase = await getSupabaseServerClient();
    const { data: userResult, error: userError } = await supabase.auth.getUser();
    if (userError || !userResult?.user) {
      return NextResponse.json({ error: "Sign in to publish a post.", code: "auth_required" }, { status: 401 });
    }

    const rateLimitResponse = await enforceRateLimit(supabase, "posts");
    if (rateLimitResponse) return rateLimitResponse;

    const insertPayload: Record<string, unknown> = {
      city_slug: parsed.data.post.city,
      tag: parsed.data.post.tag,
      title: parsed.data.post.title,
      body: parsed.data.post.body,
      image_paths: parsed.data.imagePaths,
      author_id: userResult.user.id,
      alert_type: parsed.data.post.alert_type ?? null,
    };

    let { data, error } = await supabase
      .from("posts")
      .insert(insertPayload)
      .select("id, city_slug, author_id, tag, title, body, image_paths, created_at, updated_at")
      .single();

    // Legacy compatibility: include anon_id only if the column exists.
    if (error?.message.includes("anon_id")) {
      const retry = await supabase
        .from("posts")
        .insert({ ...insertPayload, anon_id: userResult.user.id })
        .select("id, city_slug, author_id, anon_id, tag, title, body, image_paths, created_at, updated_at")
        .single();
      data = retry.data as typeof data;
      error = retry.error;
    }

    if (error) {
      console.error("Supabase post create failed:", error.message);
      return NextResponse.json({ error: error.message || "Could not publish your post." }, { status: 502 });
    }
    return NextResponse.json({ post: { ...data, mine: true } }, { status: 201 });
  } catch (error) {
    console.error("Supabase post create is unavailable:", error);
    return NextResponse.json({ error: "Supabase is not available. Check server configuration and try again." }, { status: 503 });
  }
}


