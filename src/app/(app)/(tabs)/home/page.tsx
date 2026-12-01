"use client";

import { useEffect, useState, useMemo, useRef, Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import {
  MessageSquare,
  Heart,
  Plus,
  Image as ImageIcon,
  X,
  Lock,
  MapPin,
  Store,
  Bookmark,
  Lightbulb,
  Flag,
  Trash2,
  Send,
} from "lucide-react";
import { DefaultAvatar } from "@/components/ui/default-avatar";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { HighlightsStrip, type HighlightItem } from "@/components/highlights/highlights-strip";
import { SavePostButton } from "@/components/saved/save-post-button";
import { TileBackground } from "@/components/home/tile-background";
import { CITIES } from "@/features/cities/cities";
import { POST_TAGS, type PostTag } from "@/features/posts/schema";
import { POST_ALERT_BADGE_CLASS, POST_ALERT_LABELS, POST_ALERT_TYPES, isPostAlertType, type PostAlertType } from "@/features/posts/alerts";
import { suggestTag } from "@/features/posts/tag-suggest";
import type { HighlightsResponse } from "@/features/highlights/types";
import { postsRepo, type PersistedPost } from "@/features/posts/actions";
import type { PollResult } from "@/features/posts/types";
import { processImage } from "@/lib/client-image";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Session } from "@supabase/supabase-js";
import { ToastViewport, useToast } from "@/components/ui/toast";

type CitySlug = typeof CITIES[number]["slug"];

const MOHAALLA_PROMPTS = [
  "Need a plumber nearby?",
  "Best chai spot around here?",
  "Is the road open today?",
  "Anyone know a good doctor?",
  "Power cut in your area?",
  "Looking for a PG/room?",
  "Best sabzi mandi nearby?",
  "Auto/cab available?",
];

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let state = (seed ^ 0x9e3779b9) >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    const swap = out[i];
    out[i] = out[j];
    out[j] = swap;
  }
  return out;
}

function daySeed(date: Date) {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

function countLabel(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}

const TAG_BY_TOPIC: Record<string, PostTag> = {
  ask: "Question",
  food: "Food",
  jobs: "Jobs",
  housing: "Rent",
  events: "Events",
};

function relativeTime(createdAt: string) {
  const d = new Date(createdAt);
  const now = new Date();
  const minutes = Math.floor((now.getTime() - d.getTime()) / (1000 * 60));
  if (!Number.isFinite(minutes) || minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  return `${days}d ago`;
}

function areaName(slug?: string | null) {
  return CITIES.find((city) => city.slug === slug)?.name ?? "General";
}

function HelpfulButton({
  postId,
  count,
  marked,
  onToggle,
}: {
  postId: string;
  count: number;
  marked: boolean;
  onToggle: (postId: string) => void;
}) {
  const [tipOpen, setTipOpen] = useState(false);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    };
  }, []);

  const showTip = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    setTipOpen(true);
  };

  const scheduleHide = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setTipOpen(false), 2500);
  };

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onToggle(postId);
          showTip();
          scheduleHide();
        }}
        onMouseEnter={showTip}
        onMouseLeave={() => setTipOpen(false)}
        onFocus={showTip}
        onBlur={() => setTipOpen(false)}
        aria-pressed={marked}
        aria-label={`${marked ? "Remove helpful mark" : "Mark as helpful"}, ${count} helpful marks`}
        className={`action-pill min-h-[38px] touch-manipulation gap-1.5 !px-2.5 ${
          marked
            ? "border-[rgba(214,162,74,0.32)] bg-[var(--accent-yellow-soft)] text-[var(--accent-yellow)]"
            : ""
        }`}
      >
        <Lightbulb
          className="h-[17px] w-[17px]"
          strokeWidth={1.8}
          fill={marked ? "currentColor" : "none"}
          aria-hidden="true"
        />
        {count > 0 ? (
          <span aria-live="polite" aria-atomic="true" className="tabular-nums text-[13px] font-medium">{count} helpful</span>
        ) : null}
      </button>
      {tipOpen ? (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-max max-w-[230px] -translate-x-1/2 rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-[11px] leading-snug text-[var(--ink)] shadow-[0_8px_24px_rgba(0,0,0,0.35)]"
        >
          Helpful: is post ko zyada neighbours tak pahunchata hai
        </span>
      ) : null}
    </span>
  );
}

function PollResults({
  question,
  options,
  totalVotes,
  closed,
  votedOptionId,
  onVote,
}: {
  question: string;
  options: PollResult["options"];
  totalVotes: number;
  closed: boolean;
  votedOptionId: string | null;
  onVote: (optionId: string) => void;
}) {
  const voted = Boolean(votedOptionId);
  const sorted = [...options].sort((a, b) => b.votes - a.votes);
  const showResults = closed || voted;

  return (
    <div className="border-t border-[var(--hairline)] px-4 py-4">
      <p className="dateline mb-2">
        <span className="dateline-mark" aria-hidden="true" />
        Ballot
      </p>
      <p className="text-[15px] font-medium leading-snug text-[var(--ink)]">{question}</p>

      {showResults ? (
        <div className="mt-3 space-y-2.5">
          {sorted.map((option, i) => {
            const isMine = votedOptionId === option.id;
            const leads = i === 0 && option.percent > 0;
            return (
              <div key={option.id}>
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`truncate text-[13px] ${
                      isMine
                        ? "font-medium text-[var(--ink)]"
                        : "text-[var(--body-text)]"
                    }`}
                  >
                    {option.text}
                  </span>
                  <span className="flex-none tabular-nums text-[12px] text-[var(--ash)]">
                    {closed
                      ? `${option.percent}%`
                      : `${option.votes} ${option.votes === 1 ? "vote" : "votes"}`}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full bg-[var(--surface-card)]">
                  <div
                    className={`h-full ${
                      leads ? "bg-[var(--accent-ember)]" : "bg-[var(--stone)]"
                    }`}
                    style={{ width: `${option.percent}%` }}
                  />
                </div>
                {isMine && !closed ? (
                  <span className="mt-1 inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--accent-ember-ink)]">
                    <span
                      className="h-1.5 w-1.5 bg-[var(--accent-ember)]"
                      aria-hidden="true"
                    />
                    Your vote
                  </span>
                ) : null}
              </div>
            );
          })}
          <p className="pt-0.5 text-[12px] text-[var(--ash)]">
            {totalVotes} {totalVotes === 1 ? "vote" : "votes"}
            {closed ? " · Closed" : " · Open"}
          </p>
        </div>
      ) : (
        <div className="mt-3 space-y-1.5">
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => onVote(option.id)}
              className="flex min-h-10 w-full items-center gap-2.5 rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] px-3 py-2 text-left text-[13px] text-[var(--body-text)] transition-colors hover:border-[var(--accent-ember)] hover:text-[var(--ink)]"
            >
              <span
                className="h-3 w-3 flex-none border border-[var(--hairline-strong)]"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">{option.text}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HomeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTopic = searchParams.get("topic") as CitySlug | null;
  const composeParam = searchParams.get("compose");

  const [activeTopic, setActiveTopic] = useState<CitySlug>(() => {
    const t = urlTopic as CitySlug | null;
    return t && CITIES.some((c) => c.slug === t) ? t : "general";
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [posts, setPosts] = useState<PersistedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [voteScores, setVoteScores] = useState<Record<string, number>>({});
  const [myVotes, setMyVotes] = useState<Record<string, number>>({});
  const [helpful, setHelpful] = useState<Record<string, { count: number; marked: boolean }>>({});
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [commentsByPost, setCommentsByPost] = useState<Record<string, Array<{ id: string; author: string; author_username?: string | null; body: string; created_at: string; replies: unknown[] }>>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentLoading, setCommentLoading] = useState<Record<string, boolean>>({});
  const [commentErrors, setCommentErrors] = useState<Record<string, string>>({});
  const [commentPosting, setCommentPosting] = useState<Record<string, boolean>>({});
  const [createPostOpen, setCreatePostOpen] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const { toast, showToast, dismiss } = useToast();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  const [postTitle, setPostTitle] = useState("");
  const [postBody, setPostBody] = useState("");
  const [selectedTag, setSelectedTag] = useState<PostTag>("General");
  const [selectedImages, setSelectedImages] = useState<File[]>([]);
  const [imagePreviews, setImagePreviews] = useState<string[]>([]);
  const [posting, setPosting] = useState(false);
  const [pollEnabled, setPollEnabled] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [alertType, setAlertType] = useState<PostAlertType | null>(null);
  const [alertOnly, setAlertOnly] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ postId: string; title: string } | null>(null);
  const [reportReason, setReportReason] = useState("other");
  const [reportDetails, setReportDetails] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [heroPlace, setHeroPlace] = useState<string | null>(null);
  const [heroTick, setHeroTick] = useState(0);
  const [heroReady, setHeroReady] = useState(false);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [postTagFilter, setPostTagFilter] = useState<PostTag | "all">("all");
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [feedVersion, setFeedVersion] = useState(0);
  const [activity, setActivity] = useState<HighlightsResponse | null>(null);
  const [quickAsk, setQuickAsk] = useState("");
  const [nowMs, setNowMs] = useState(0);
  const [helpfulRankSnapshot, setHelpfulRankSnapshot] = useState<Record<string, { count: number; marked: boolean }>>({});
  const [voteRankSnapshot, setVoteRankSnapshot] = useState<Record<string, number>>({});
  const helpfulRef = useRef(helpful);
  const voteRef = useRef(voteScores);
  const [polls, setPolls] = useState<Record<string, PollResult>>({});
  const [votedPolls, setVotedPolls] = useState<Record<string, string>>({});

  const clientId = typeof window !== "undefined" ? localStorage.getItem("civiccircle-client-id") || crypto.randomUUID() : "";
  const supabaseUrl = typeof window !== "undefined" ? process.env.NEXT_PUBLIC_SUPABASE_URL : "";
  if (typeof window !== "undefined" && !localStorage.getItem("civiccircle-client-id")) {
    localStorage.setItem("civiccircle-client-id", clientId);
  }

  const normalizeImageUrl = (path: string) => {
    if (!path) return path;
    if (path.startsWith("http://") || path.startsWith("https://")) return path;
    return `${supabaseUrl}/storage/v1/object/public/post-images/${path}`;
  };

  useEffect(() => {
    if (!urlTopic || !CITIES.some((c) => c.slug === urlTopic)) return;
    const id = window.setTimeout(() => {
      setActiveTopic((current) => (current === urlTopic ? current : urlTopic));
    }, 0);
    return () => window.clearTimeout(id);
  }, [urlTopic]);

  // Bottom-nav create button deep-links here with ?compose=1.
  useEffect(() => {
    if (composeParam !== "1") return;
    // Defer the state update so the effect body stays free of synchronous
    // cascading renders (same pattern as the topic-sync effect above).
    window.setTimeout(() => {
      setSelectedTag(TAG_BY_TOPIC[activeTopic] ?? "General");
      setCreatePostOpen(true);
    }, 0);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("compose");
    const qs = params.toString();
    router.replace(qs ? `/home?${qs}` : "/home", { scroll: false });
  }, [composeParam, router, searchParams, activeTopic]);

  useEffect(() => {
    let seen = false;
    try {
      seen = window.localStorage.getItem("civiccircle-tour-seen") === "true";
    } catch {
      seen = false;
    }
    if (seen) return;
    const id = window.setTimeout(() => setShowTour(true), 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    helpfulRef.current = helpful;
  }, [helpful]);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      const id = window.setTimeout(() => setSignedIn(false), 0);
      return () => window.clearTimeout(id);
    }
    let active = true;
    void supabase.auth.getSession().then(({ data }: { data: { session: Session | null } }) => {
      if (active) setSignedIn(Boolean(data.session?.user));
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event: string, session: Session | null) => {
      setSignedIn(Boolean(session?.user));
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    voteRef.current = voteScores;
  }, [voteScores]);

  useEffect(() => {
    const readyId = window.setTimeout(() => setHeroReady(true), 0);
    const id = window.setInterval(() => setHeroTick((t) => t + 1), 60000);
    const rankId = window.setInterval(() => {
      setHelpfulRankSnapshot(helpfulRef.current);
      setVoteRankSnapshot(voteRef.current);
      setNowMs(Date.now());
    }, 150000);
    return () => {
      window.clearTimeout(readyId);
      window.clearInterval(id);
      window.clearInterval(rankId);
    };
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem("civiccircle-post-searches");
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        if (Array.isArray(parsed)) {
          setRecentSearches(parsed.filter((v): v is string => typeof v === "string").slice(0, 5));
        }
      } catch {}
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  function rememberSearch(value: string) {
    const q = value.trim();
    if (q.length < 2) return;
    setRecentSearches((prev) => {
      const next = [q, ...prev.filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(0, 5);
      try {
        window.localStorage.setItem("civiccircle-post-searches", JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  useEffect(() => {
    let active = true;
    fetch("/api/area/nearby")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const name = typeof data.localityName === "string" ? data.localityName.trim() : "";
        if (name && name !== "Your area") setHeroPlace(name);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => setNowMs(Date.now()), 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/highlights")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setActivity(data as HighlightsResponse);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const datelineLabel = useMemo(() => {
    void heroTick;
    if (!heroReady) return "Today";
    return new Date().toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  }, [heroReady, heroTick]);

  const promptChips = useMemo(() => {
    if (!heroReady) return [...MOHAALLA_PROMPTS];
    return seededShuffle(MOHAALLA_PROMPTS, daySeed(new Date()));
  }, [heroReady]);

  function openComposer(tag?: PostTag) {
    setSelectedTag(tag ?? TAG_BY_TOPIC[activeTopic] ?? "General");
    setCreatePostOpen(true);
  }

  function dismissTour() {
    setShowTour(false);
    try {
      window.localStorage.setItem("civiccircle-tour-seen", "true");
    } catch {
      // Storage can be unavailable in private mode; the card still closes.
    }
  }

  function startPromptPost(prompt: string, tag?: PostTag) {
    setErrorMsg(null);
    const onboarded = typeof window !== "undefined" ? localStorage.getItem("civiccircle-onboarded") === "true" : false;
    const ageVerified = typeof window !== "undefined" ? localStorage.getItem("civiccircle-age-verified") === "true" : false;
    if (!onboarded || !ageVerified) {
      router.replace("/onboarding");
      return;
    }
    setPostTitle(prompt);
    setPostBody("");
    setSelectedTag(tag ?? TAG_BY_TOPIC[activeTopic] ?? "General");
    setCreatePostOpen(true);
  }

  function submitQuickAsk(e: React.FormEvent) {
    e.preventDefault();
    const question = quickAsk.trim();
    if (!question) return;
    setQuickAsk("");
    startPromptPost(question, "Question");
  }

  useEffect(() => {
    const onboarded = typeof window !== "undefined" ? localStorage.getItem("civiccircle-onboarded") : null;
    if (!onboarded) {
      router.replace("/onboarding");
      return;
    }

    let active = true;
    const start = window.setTimeout(() => {
      if (active) {
        setLoading(true);
        setPostsError(null);
      }
    }, 0);
    postsRepo.listPosts(activeTopic === "general" ? undefined : activeTopic)
      .then((data) => {
        if (!active) return;
        setPosts(data);
        const scoreMap: Record<string, number> = {};
        const mineMap: Record<string, number> = {};
        for (const p of data) {
          scoreMap[p.id] = p.votes || 0;
          mineMap[p.id] = p.user_vote || 0;
        }
        setVoteScores(scoreMap);
        setMyVotes(mineMap);
        const helpfulMap: Record<string, { count: number; marked: boolean }> = {};
        for (const p of data) {
          helpfulMap[p.id] = {
            count: p.helpful_count || 0,
            marked: Boolean(p.helpful_marked),
          };
        }
        setHelpful(helpfulMap);
        setHelpfulRankSnapshot(helpfulMap);
        setVoteRankSnapshot(scoreMap);
        const pollMap: Record<string, PollResult> = {};
        for (const p of data) {
          const poll = p.poll;
          if (!poll) continue;
          pollMap[poll.id] = {
            poll,
            options: (poll.options ?? []).map((o) => ({ id: o.id, text: o.text, votes: 0, percent: 0 })),
            totalVotes: 0,
            closed: Date.parse(poll.expires_at) <= Date.now(),
          };
        }
        setPolls((prev) => ({ ...prev, ...pollMap }));
        setPostsError(null);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setPostsError("Could not load posts. Check your connection and try again.");
        setLoading(false);
      });

    return () => {
      active = false;
      window.clearTimeout(start);
    };
  }, [activeTopic, router, feedVersion]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = posts.filter((p) => {
      if (alertOnly && !p.alert_type) return false;
      if (postTagFilter !== "all" && p.tag !== postTagFilter) return false;
      if (!q) return true;
      return p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q);
    });
    const hotScore = (p: (typeof filtered)[number]) => {
      const helpful = helpfulRankSnapshot[p.id]?.count ?? p.helpful_count ?? 0;
      const likes = voteRankSnapshot[p.id] ?? p.votes ?? 0;
      const score = helpful * 3 + likes;
      const created = Date.parse(p.created_at);
      const ageHours = Number.isFinite(created) && nowMs > 0 ? Math.max(0, (nowMs - created) / 3600000) : 48;
      const recencyBoost = Math.max(0, 48 - ageHours) / 48; // new posts get boost for 48h
      return Math.log10(Math.max(score, 1)) + recencyBoost * 2 + score * 0.01;
    };

    return filtered.sort((a, b) => {
      const diff = hotScore(b) - hotScore(a);
      if (diff !== 0) return diff;
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  }, [posts, searchQuery, postTagFilter, alertOnly, helpfulRankSnapshot, voteRankSnapshot, nowMs]);

  const activeTopicName = CITIES.find((c) => c.slug === activeTopic)?.name ?? "General";

  const tagSuggestion = useMemo(() => suggestTag(postTitle, postBody), [postTitle, postBody]);
  const showTagSuggestion = tagSuggestion !== null && tagSuggestion.tag !== selectedTag;

  const highlightItems = useMemo<HighlightItem[]>(() => {
    const items: HighlightItem[] = [];
    const recent =
      nowMs > 0
        ? posts.filter((post) => {
            const created = Date.parse(post.created_at);
            return Number.isFinite(created) && nowMs - created <= 48 * 60 * 60 * 1000;
          })
        : [];

    if (recent.length > 0) {
      items.push({
        id: "fresh",
        title: `${recent.length} fresh ${recent.length === 1 ? "post" : "posts"} in ${activeTopicName}`,
        detail: "Posted in the last 48 hours",
        href: "#community-feed",
        icon: "flame",
        accent: "yellow",
      });
    }

    const tagCounts = new Map<string, number>();
    for (const post of recent) {
      const tag = post.tag || "General";
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
    const topTag = [...tagCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topTag && topTag[1] > 0) {
      items.push({
        id: "tag",
        title: `#${topTag[0]} is the busiest tag`,
        detail: `${topTag[1]} recent ${topTag[1] === 1 ? "post" : "posts"} in this board`,
        href: "#community-feed",
        icon: "trend",
        accent: "blue",
      });
    }

    if (activity?.chat.busy) {
      items.push({
        id: "chat",
        title: `Chat is live${activity.chat.localityName ? ` in ${activity.chat.localityName}` : " nearby"}`,
        detail: `${activity.chat.recent} messages in the last 30 minutes`,
        href: "/nearby",
        icon: "chat",
        accent: "green",
      });
    }

    const topBoard = activity?.posts.byBoard.find((entry) => entry.slug !== activeTopic);
    if (topBoard) {
      const name = CITIES.find((city) => city.slug === topBoard.slug)?.name ?? topBoard.slug;
      items.push({
        id: "board",
        title: `${name} is buzzing`,
        detail: `${topBoard.count} new ${topBoard.count === 1 ? "post" : "posts"} in 48 hours`,
        href: `/home?topic=${encodeURIComponent(topBoard.slug)}`,
        icon: "trend",
        accent: "red",
      });
    }

    return items.slice(0, 5);
  }, [posts, activity, activeTopic, activeTopicName, nowMs]);

  async function handlePollVote(pollId: string, optionId: string) {
    setVotedPolls((prev) => ({ ...prev, [pollId]: optionId }));
    const result = await postsRepo.votePoll(pollId, optionId);
    if (result) {
      setPolls((prev) => ({ ...prev, [pollId]: result }));
    } else {
      setVotedPolls((prev) => {
        const next = { ...prev };
        delete next[pollId];
        return next;
      });
    }
  }

  const getLikeCount = (postId: string) => voteScores[postId] ?? 0;
  const isLiked = (postId: string) => (myVotes[postId] ?? 0) > 0;

  async function handleUpvote(postId: string, e?: React.MouseEvent) {
    e?.stopPropagation();
    e?.preventDefault();
    if (signedIn === false) {
      showToast("Sign in to like");
      return;
    }
    const liked = isLiked(postId);
    const currentScore = getLikeCount(postId);
    const nextVote = liked ? 0 : 1;
    const optimisticScore = Math.max(0, currentScore + (liked ? -1 : 1));

    setMyVotes((prev) => ({ ...prev, [postId]: nextVote }));
    setVoteScores((prev) => ({ ...prev, [postId]: optimisticScore }));

    try {
      const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/votes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vote: nextVote }),
      });
      const data = (await response.json().catch(() => null)) as { score?: number; vote?: number } | null;
      if (response.ok && data) {
        if (typeof data.score === "number") {
          setVoteScores((prev) => ({ ...prev, [postId]: data.score as number }));
        }
        if (typeof data.vote === "number") {
          setMyVotes((prev) => ({ ...prev, [postId]: data.vote as number }));
        }
        showToast(liked ? "Removed" : "Liked");
      } else {
        setMyVotes((prev) => ({ ...prev, [postId]: liked ? 1 : 0 }));
        setVoteScores((prev) => ({ ...prev, [postId]: currentScore }));
        showToast("Could not save your like.", {
          tone: "error",
          actionLabel: "Retry",
          onAction: () => void handleUpvote(postId),
        });
      }
    } catch {
      setMyVotes((prev) => ({ ...prev, [postId]: liked ? 1 : 0 }));
      setVoteScores((prev) => ({ ...prev, [postId]: currentScore }));
      showToast("Could not save your like.", {
        tone: "error",
        actionLabel: "Retry",
        onAction: () => void handleUpvote(postId),
      });
    }
  }

  async function handleHelpful(postId: string) {
    if (signedIn === false) {
      showToast("Sign in to mark helpful");
      return;
    }
    const current = helpful[postId] ?? { count: 0, marked: false };
    const optimistic = {
      count: Math.max(0, current.count + (current.marked ? -1 : 1)),
      marked: !current.marked,
    };
    setHelpful((prev) => ({ ...prev, [postId]: optimistic }));
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, helpful_count: optimistic.count, helpful_marked: optimistic.marked } : p)),
    );

    try {
      const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/helpful`, {
        method: current.marked ? "DELETE" : "POST",
      });
      if (!response.ok) throw new Error("Helpful update failed.");
      const data = (await response.json()) as {
        helpfulCount?: number | null;
        marked?: boolean;
      };
      const next = {
        count: typeof data.helpfulCount === "number" ? data.helpfulCount : optimistic.count,
        marked: typeof data.marked === "boolean" ? data.marked : optimistic.marked,
      };
      setHelpful((prev) => ({ ...prev, [postId]: next }));
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, helpful_count: next.count, helpful_marked: next.marked } : p)),
      );
      showToast(next.marked ? "Marked helpful" : "Removed");
    } catch {
      setHelpful((prev) => ({ ...prev, [postId]: current }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, helpful_count: current.count, helpful_marked: current.marked } : p,
        ),
      );
      showToast("Could not save your helpful mark.", {
        tone: "error",
        actionLabel: "Retry",
        onAction: () => void handleHelpful(postId),
      });
    }
  }

  async function loadComments(postId: string) {
    setCommentLoading((prev) => ({ ...prev, [postId]: true }));
    setCommentErrors((prev) => ({ ...prev, [postId]: "" }));
    try {
      const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/comments`, { cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as {
        comments?: Array<{ id: string; author: string; author_username?: string | null; body: string; created_at: string; replies?: unknown[] }>;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Could not load comments.");
      setCommentsByPost((prev) => ({ ...prev, [postId]: (json.comments ?? []).map((c) => ({ ...c, replies: c.replies ?? [] })) }));
    } catch (err) {
      setCommentErrors((prev) => ({
        ...prev,
        [postId]: err instanceof Error ? err.message : "Could not load comments.",
      }));
    } finally {
      setCommentLoading((prev) => ({ ...prev, [postId]: false }));
    }
  }

  async function toggleComments(postId: string) {
    const nextOpen = !expandedComments[postId];
    setExpandedComments((prev) => ({ ...prev, [postId]: nextOpen }));
    if (!nextOpen || commentsByPost[postId]) return;
    await loadComments(postId);
  }

  async function submitComment(postId: string) {
    if (signedIn === false) {
      showToast("Sign in to comment");
      return;
    }
    const body = (commentDrafts[postId] ?? "").trim();
    if (!body) return;
    const scrollY = window.scrollY;
    setCommentPosting((prev) => ({ ...prev, [postId]: true }));
    try {
      const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const json = (await res.json().catch(() => ({}))) as { comment?: { id: string; author: string; author_username?: string | null; body: string; created_at: string; replies?: unknown[] }; error?: string };
      if (!res.ok) throw new Error(json.error || "Could not post comment.");
      if (json.comment) {
        setCommentsByPost((prev) => ({ ...prev, [postId]: [...(prev[postId] ?? []), { ...json.comment!, replies: json.comment!.replies ?? [] }] }));
        setCommentDrafts((prev) => ({ ...prev, [postId]: "" }));
        window.requestAnimationFrame(() => {
          if (Math.abs(window.scrollY - scrollY) > 4) {
            window.scrollTo(0, scrollY);
          }
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not post comment.", { tone: "error" });
    } finally {
      setCommentPosting((prev) => ({ ...prev, [postId]: false }));
    }
  }

  async function handleDeletePost(postId: string) {
    setDeleteError(null);
    try {
      const cleanupWarning = await postsRepo.deletePost(postId);
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      if (cleanupWarning) setDeleteError(cleanupWarning);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete this post. Please try again.");
    }
  }

  async function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>) {
    if (!e.target.files) return;
    const files = Array.from(e.target.files).slice(0, 4 - selectedImages.length);
    const newFiles: File[] = [];
    const newPreviews: string[] = [];

    for (const f of files) {
      try {
        const processed = await processImage(f, "post");
        const fileObj = new File([processed.blob], "post.webp", { type: "image/webp" });
        newFiles.push(fileObj);
        newPreviews.push(URL.createObjectURL(processed.blob));
      } catch {
        // skip failed image
      }
    }
    setSelectedImages((prev) => [...prev, ...newFiles]);
    setImagePreviews((prev) => [...prev, ...newPreviews]);
  }

  function removeImage(index: number) {
    setSelectedImages((prev) => prev.filter((_, i) => i !== index));
    setImagePreviews((prev) => {
      URL.revokeObjectURL(prev[index]);
      return prev.filter((_, i) => i !== index);
    });
  }

  async function submitPostReport() {
    if (!reportTarget) return;
    setReportBusy(true);
    setReportNotice(null);
    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "post",
          targetId: reportTarget.postId,
          reason: reportReason,
          details: reportDetails.trim(),
        }),
      });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Could not submit your report.");
      setReportNotice("Report submitted.");
      setReportTarget(null);
      setReportDetails("");
      setReportReason("other");
    } catch {
      setReportNotice("Could not submit your report. Please try again.");
    } finally {
      setReportBusy(false);
    }
  }

  async function handleCreatePost(e?: React.FormEvent) {
    e?.preventDefault();
    const trimmedOptions = pollOptions.map((o) => o.trim()).filter((o) => o.length > 0);
    if (pollEnabled && (pollQuestion.trim().length === 0 || trimmedOptions.length < 2)) return;
    if (!postTitle.trim() || !postBody.trim()) return;
    setPosting(true);
    setErrorMsg(null);

    try {
      let imagePaths: string[] = [];
      if (selectedImages.length > 0) {
        imagePaths = await postsRepo.uploadPostImages(selectedImages);
      }

      const created = await postsRepo.createPost(
        {
          city: activeTopic,
          tag: selectedTag,
          title: postTitle.trim(),
          body: postBody.trim(),
        },
        imagePaths,
        clientId,
        alertType,
      );

      if (pollEnabled && pollQuestion.trim().length > 0 && trimmedOptions.length >= 2) {
        const createdPoll = await postsRepo.createPoll({
          postId: created.id,
          question: pollQuestion.trim(),
          options: trimmedOptions,
        });
        setPolls((prev) => ({
          ...prev,
          [createdPoll.poll.id]: {
            poll: createdPoll.poll,
            options: createdPoll.options.map((o) => ({ ...o, votes: 0, percent: 0 })),
            totalVotes: 0,
            closed: Date.parse(createdPoll.poll.expires_at) <= Date.now(),
          },
        }));
      }

      setPosts((prev) => [created, ...prev]);
      setPostTitle("");
      setPostBody("");
      setSelectedImages([]);
      setImagePreviews([]);
      setAlertType(null);
      setCreatePostOpen(false);
      setPollEnabled(false);
      setPollQuestion("");
      setPollOptions(["", ""]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create post. Please try again.");
    } finally {
      setPosting(false);
    }
  }

  useEffect(() => {
    if (!createPostOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCreatePostOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createPostOpen]);

  return (
    <div className="flex min-h-[100dvh] w-full min-w-0 flex-col bg-[var(--canvas)]">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-[var(--hairline)] bg-[var(--canvas)]">
        <div className="flex items-center justify-between gap-2 px-4 py-3 pt-[max(env(safe-area-inset-top),12px)] sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Link href="/home" className="flex min-h-11 min-w-0 items-center gap-2.5" aria-label="CivicCircle home">
              <Image
                src="/brand/logo.png"
                alt=""
                width={32}
                height={20}
                priority
                loading="eager"
                className="h-5 w-auto flex-none"
              />
              <span className="truncate font-display text-[19px] leading-none text-[var(--ink)]">
                CivicCircle
              </span>
            </Link>
          </div>

          <div className="flex flex-none items-center gap-0.5">
            <Link
              href="/saved"
              aria-label="Saved posts and places"
              className="btn btn-icon text-[var(--mute)] hover:bg-[var(--surface-elevated)]"
            >
              <Bookmark className="h-[18px] w-[18px]" strokeWidth={1.7} />
            </Link>
            <Link
              href="/nearby"
              aria-label="Nearby"
              className="btn btn-icon text-[var(--mute)] hover:bg-[var(--surface-elevated)]"
            >
              <MapPin className="h-[18px] w-[18px]" strokeWidth={1.7} />
            </Link>
            <button
              type="button"
              aria-label={searchOpen ? "Close search" : "Search posts"}
              aria-expanded={searchOpen}
              aria-controls="post-search"
              onClick={() => setSearchOpen((v) => !v)}
              className="btn btn-icon text-[var(--mute)] hover:bg-[var(--surface-elevated)]"
            >
              <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
            </button>
            <NotificationBell />
          </div>
        </div>

        {searchOpen && (
          <div className="space-y-3 border-t border-[var(--hairline)] px-4 pb-4 pt-3 sm:px-6">
            <label className="sr-only" htmlFor="post-search">
              Search posts
            </label>
            <input
              id="post-search"
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") rememberSearch(searchQuery);
              }}
              onBlur={() => rememberSearch(searchQuery)}
              placeholder="Search this board by keyword"
              className="field field-lg"
            />

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-medium text-[var(--mute)]">Filter by tag</p>
                {(searchQuery || postTagFilter !== "all") ? (
                  <button
                    type="button"
                    className="text-[12px] font-medium text-[var(--accent-ember-ink)]"
                    onClick={() => {
                      setSearchQuery("");
                      setPostTagFilter("all");
                    }}
                  >
                    Clear
                  </button>
                ) : null}
              </div>
              <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1">
                <button
                  type="button"
                  onClick={() => setPostTagFilter("all")}
                  className={`topic-chip flex-none ${postTagFilter === "all" ? "topic-chip--active" : "topic-chip--inactive"}`}
                >
                  All tags
                </button>
                {POST_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setPostTagFilter(tag)}
                    className={`topic-chip flex-none ${postTagFilter === tag ? "topic-chip--active" : "topic-chip--inactive"}`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            {recentSearches.length > 0 ? (
              <div className="space-y-2">
                <p className="text-[12px] font-medium text-[var(--mute)]">Recent searches</p>
                <div className="flex flex-wrap gap-2">
                  {recentSearches.map((term) => (
                    <button
                      key={term}
                      type="button"
                      className="inline-flex min-h-8 items-center rounded-[var(--radius-sm)] border border-[var(--hairline)] bg-[var(--surface-elevated)] px-3 text-[12px] text-[var(--body-text)] transition-colors hover:border-[var(--hairline-strong)] hover:text-[var(--ink)]"
                      onClick={() => setSearchQuery(term)}
                    >
                      {term}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </header>

      <div className="flex-1">
        {/* Location + search */}
        <div className="flex items-center gap-2 px-4 pt-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2">
            <MapPin className="h-3.5 w-3.5 flex-none text-[var(--accent)]" strokeWidth={1.8} aria-hidden="true" />
            <span className="min-w-0 truncate text-[12px] font-medium text-[var(--ink)]">
              {heroPlace ?? activeTopicName}
            </span>
            <span className="flex-none text-[var(--ash)]" aria-hidden="true">·</span>
            <span className="flex-none text-[12px] text-[var(--mute)]">{datelineLabel}</span>
          </div>
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Search posts"
            className="btn btn-sm btn-tertiary h-[38px] flex-none"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            Search
          </button>
        </div>

        {/* Hero */}
        <section className="px-4 pt-3 sm:px-6">
          <div className="home-hero relative isolate overflow-hidden rounded-[24px] border border-[var(--hairline)]">
            {/* Mohalla illustration: desktop only */}
            <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[55%] md:block">
              <Image
                src="/brand/hero-mohalla.png"
                alt="Indian mohalla illustration"
                fill
                priority
                sizes="(max-width: 768px) 0px, 55vw"
                className="object-cover object-center"
              />
            </div>

            {/* Blend the illustration edge into the green panel */}
            <div
              className="pointer-events-none absolute inset-0 hidden md:block"
              style={{
                background:
                  "linear-gradient(90deg, #0d2010 0%, #0d2010 46%, rgba(13,32,16,0.9) 68%, rgba(13,32,16,0.35) 86%, transparent 100%)",
              }}
              aria-hidden="true"
            />

            <div className="relative z-10 px-5 pb-5 pt-6 sm:px-7 sm:pb-7 sm:pt-8 md:max-w-[58%]">
              <h1 className="text-[34px] font-semibold leading-[1.03] tracking-[-0.02em] text-white sm:text-[44px]">
                {activeTopic === "general"
                  ? "Your mohalla, right now."
                  : `${activeTopicName}, right now.`}
              </h1>
              <p className="mt-2.5 max-w-md text-[14px] leading-relaxed text-[#c9dccf]">
                See what&apos;s happening around you.
              </p>

              <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[rgba(29,185,84,0.32)] bg-[rgba(29,185,84,0.12)] px-2.5 py-1 text-[11px] font-medium text-[#7ee2a8]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
                {activity
                  ? `${activity.posts.total} ${activity.posts.total === 1 ? "post" : "posts"} nearby`
                  : "Neighbours active nearby"}
              </span>

              <div className="home-hero-actions mt-4 flex flex-wrap items-center gap-2">
                <a href="#community-feed" className="btn btn-primary">
                  Read Mohalla Board
                </a>
                <Link href="/nearby" className="btn btn-tertiary">
                  <MapPin className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                  Nearby
                </Link>
              </div>

              <p className="mt-3.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#9db8a4]">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                  No login needed
                </span>
                <span className="dateline-sep" aria-hidden="true">·</span>
                <span>Approximate area only</span>
                <span className="dateline-sep" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setShowTour(true)}
                  className="inline-flex min-h-11 items-center underline decoration-[rgba(157,184,164,0.5)] underline-offset-2 transition-colors hover:text-white"
                >
                  How it works
                </button>
              </p>
            </div>
          </div>
        </section>

        {showTour ? (
          <section id="how-it-works" aria-label="How CivicCircle works" className="px-4 pt-4 sm:px-6">
            <div className="feed-card p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--ink)]">New here? How CivicCircle works</h2>
                  <p className="mt-1 text-[13px] text-[var(--mute)]">Three things you can do right now.</p>
                </div>
                <button
                  type="button"
                  onClick={dismissTour}
                  aria-label="Dismiss intro"
                  className="btn btn-icon btn-secondary -mr-1 -mt-1 text-[var(--mute)]"
                >
                  <X className="h-4 w-4" strokeWidth={1.8} />
                </button>
              </div>
              <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-[var(--body-text)]">
                <li>
                  <strong className="font-semibold text-[var(--ink)]">Read the board.</strong> Posts from
                  neighbours in your area. No login needed.
                </li>
                <li>
                  <strong className="font-semibold text-[var(--ink)]">Post anonymously.</strong> Ask a question,
                  share an update, or recommend a place.
                </li>
                <li>
                  <strong className="font-semibold text-[var(--ink)]">Check Nearby.</strong> Shops, vendors,
                  doctors and reviews around you.
                </li>
              </ul>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" onClick={dismissTour} className="btn btn-primary min-h-9">
                  Got it
                </button>
                <Link href="/nearby" className="btn btn-tertiary min-h-9">
                  Explore nearby
                </Link>
              </div>
            </div>
          </section>
        ) : null}

        {/* What would you like to do? */}
        <section className="px-4 pt-5 sm:px-6">
          <h2 className="text-[15px] font-semibold text-[var(--ink)]">What would you like to do?</h2>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div
              className="row-span-2 relative flex flex-col overflow-hidden rounded-[18px] border p-4 sm:row-span-1"
              style={{ backgroundColor: "#0b2412", borderColor: "rgba(29,185,84,0.28)" }}
            >
              <TileBackground
                src="/brand/tile-post.png"
                fallback="#0b2412"
                overlay="linear-gradient(160deg, rgba(10,46,22,0.55) 0%, rgba(6,22,11,0.9) 100%)"
                priority
              />

              <div className="relative z-10 flex h-full flex-col">
                <button
                  type="button"
                  onClick={() => openComposer()}
                  aria-label="Post to Mohalla"
                  className="home-fab"
                >
                  <Plus className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
                </button>
                <p className="mt-3 text-[14px] font-semibold text-white">Post to Mohalla</p>
                <p className="mt-0.5 text-[12px] leading-snug text-[#cfe2d4]">
                  Ask a question, share an update or recommendation
                </p>
                <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
                  <button
                    type="button"
                    onClick={() => openComposer("Question")}
                    className="home-chip"
                    style={{
                      background: "rgba(29,185,84,0.2)",
                      borderColor: "rgba(29,185,84,0.42)",
                      color: "#a8f0c4",
                    }}
                  >
                    Ask Question
                  </button>
                  <button
                    type="button"
                    onClick={() => openComposer("General")}
                    className="home-chip"
                  >
                    Give Update
                  </button>
                </div>
              </div>
            </div>

            <Link
              href="/nearby"
              className="relative flex flex-col overflow-hidden rounded-[18px] border p-4 transition-colors hover:brightness-110"
              style={{ backgroundColor: "#2a1c07", borderColor: "rgba(245,158,11,0.3)" }}
            >
              <TileBackground
                src="/brand/tile-shops.png"
                fallback="#2a1c07"
                overlay="linear-gradient(160deg, rgba(58,34,6,0.55) 0%, rgba(28,16,3,0.9) 100%)"
              />

              <div className="relative z-10 flex h-full flex-col">
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-[12px] bg-[rgba(245,158,11,0.22)] text-[#ffd28a]">
                  <Store className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                </span>
                <p className="mt-2.5 text-[13px] font-semibold leading-tight text-white">
                  Nearby
                </p>
                <p className="mt-0.5 text-[11px] leading-snug text-[#f0dcc0]">
                  Shops, vendors, doctors &amp; reviews
                </p>
              </div>
            </Link>

            <Link
              href={`/chat/${activeTopic}`}
              className="relative flex flex-col overflow-hidden rounded-[18px] border p-4 transition-colors hover:brightness-110"
              style={{ backgroundColor: "#08182f", borderColor: "rgba(59,130,246,0.3)" }}
            >
              <TileBackground
                src="/brand/tile-chat.png"
                fallback="#08182f"
                overlay="linear-gradient(160deg, rgba(12,34,72,0.55) 0%, rgba(5,15,35,0.9) 100%)"
              />

              <div className="relative z-10 flex h-full flex-col">
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-[12px] bg-[rgba(59,130,246,0.24)] text-[#a8ccff]">
                  <MessageSquare className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                </span>
                <p className="mt-2.5 text-[13px] font-semibold leading-tight text-white">
                  Join General Chat
                </p>
                <p className="mt-0.5 text-[11px] leading-snug text-[#cfe0ff]">
                  Chat with neighbors in real time
                </p>
              </div>
            </Link>
          </div>
        </section>

        {/* Quick questions */}
        <section className="px-4 pt-4 sm:px-6">
          <div className="rounded-[20px] border border-[var(--hairline)] bg-[var(--surface)] p-4">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-[rgba(29,185,84,0.14)] text-[var(--accent)]">
                <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-[var(--ink)]">Quick Questions from Neighbors</p>
                <p className="text-[11px] text-[var(--mute)]">What neighbors are asking right now:</p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {promptChips.slice(0, 6).map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => startPromptPost(prompt)}
                  className="home-chip"
                >
                  {prompt}
                </button>
              ))}
            </div>

            <form
              onSubmit={submitQuickAsk}
              className="mt-3 flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[var(--surface-elevated)] py-1 pl-3.5 pr-1"
            >
              <input
                type="text"
                value={quickAsk}
                onChange={(e) => setQuickAsk(e.target.value)}
                placeholder="Ask your mohalla anything..."
                aria-label="Ask your mohalla anything"
                className="home-ask-input"
              />
              <button
                type="submit"
                aria-label="Ask"
                disabled={!quickAsk.trim()}
                className="home-ask-send"
              >
                <Send className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </form>
          </div>
        </section>

        <div className="hairline-divider mt-5" />

        {/* Board controls */}
        <section id="community-feed" className="scroll-mt-24 px-4 pb-2 pt-7 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="dateline">
                <span className="dateline-mark" aria-hidden="true" />
                Board
              </p>
              <h2 className="mt-2 font-display text-[30px] leading-none text-[var(--ink)]">
                {activeTopicName}
              </h2>
            </div>

            <span className="pb-1 text-[12px] text-[var(--ash)]">Latest posts</span>
          </div>

          {/* Topic chips */}
          <div className="no-scrollbar -mx-1 mt-4 flex items-center gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
            <button
              type="button"
              onClick={() => setAlertOnly((v) => !v)}
              aria-pressed={alertOnly}
              className={`topic-chip flex-none ${alertOnly ? "topic-chip--active" : "topic-chip--inactive"}`}
            >
              Alerts
            </button>
            {CITIES.map((topic) => {
              const isActive = activeTopic === topic.slug;
              return (
                <button
                  key={topic.slug}
                  type="button"
                  onClick={() => setActiveTopic(topic.slug)}
                  aria-pressed={isActive}
                  className={`topic-chip flex-none ${isActive ? "topic-chip--active" : "topic-chip--inactive"}`}
                >
                  {topic.name}
                </button>
              );
            })}
          </div>
        </section>

        <section className="px-4 pt-4 sm:px-6">
          <HighlightsStrip items={highlightItems} />
        </section>

        {/* Post feed */}
        <section className="px-4 pb-10 pt-4 sm:px-6">
          {deleteError ? (
            <div
              className="mb-3 rounded-[var(--radius-md)] border border-[rgba(217,106,96,0.28)] bg-[var(--accent-red-soft)] px-4 py-3 text-[13px] text-[var(--accent-red)]"
              role="alert"
            >
              {deleteError}
            </div>
          ) : null}

          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="dateline">
              <span className="dateline-mark" aria-hidden="true" />
              Community feed
            </span>
            <span className="text-[12px] tabular-nums text-[var(--ash)]">
              {filteredPosts.length} {filteredPosts.length === 1 ? "post" : "posts"}
            </span>
          </div>

          {loading && filteredPosts.length === 0 ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="feed-card animate-[skeleton-pulse_1.6s_ease-in-out_infinite] space-y-3 p-4">
                  <div className="h-3 w-24 rounded bg-[var(--surface-card)]" />
                  <div className="h-4 w-3/4 rounded bg-[var(--hairline)]" />
                  <div className="h-3 w-full rounded bg-[var(--surface-card)]" />
                  <div className="h-3 w-1/2 rounded bg-[var(--surface-card)]" />
                </div>
              ))}
            </div>
          ) : postsError && posts.length === 0 ? (
            <div className="feed-card px-5 py-10 text-center">
              <span className="app-tile mx-auto mb-4 h-11 w-11 text-[var(--ash)]">
                <MessageSquare className="h-5 w-5" strokeWidth={1.7} />
              </span>
              <p className="text-[15px] font-medium text-[var(--ink)]">Couldn&apos;t load posts</p>
              <p className="mt-1 text-[13px] text-[var(--mute)]">{postsError}</p>
              <button
                onClick={() => setFeedVersion((v) => v + 1)}
                className="btn btn-primary mx-auto mt-5"
              >
                Try again
              </button>
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="feed-card px-5 py-10 text-center">
              <span className="app-tile mx-auto mb-4 h-11 w-11 text-[var(--ash)]">
                <MessageSquare className="h-5 w-5" strokeWidth={1.7} />
              </span>
              <p className="text-[15px] font-medium text-[var(--ink)]">
                {searchQuery || postTagFilter !== "all"
                  ? "No posts match your filters"
                  : `No posts in ${activeTopicName} yet`}
              </p>
              <p className="mt-1 text-[13px] text-[var(--mute)]">
                {searchQuery || postTagFilter !== "all"
                  ? "Try a different keyword or tag, or clear filters."
                  : "Be the first to post here. It only takes a minute."}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                {(searchQuery || postTagFilter !== "all") ? (
                  <button
                    onClick={() => {
                      setSearchQuery("");
                      setPostTagFilter("all");
                    }}
                    className="btn btn-tertiary"
                  >
                    Clear filters
                  </button>
                ) : activeTopic === "general" ? (
                  <Link href="/nearby" className="btn btn-tertiary">
                    Explore nearby
                  </Link>
                ) : (
                  <button onClick={() => setActiveTopic("general")} className="btn btn-tertiary">
                    See General
                  </button>
                )}
                <button
                  onClick={() => openComposer()}
                  className="btn btn-primary"
                >
                  <Plus className="h-4 w-4" strokeWidth={2} />
                  Create post
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredPosts.map((post) => (
                <article key={post.id} className={`feed-card overflow-hidden ${post.alert_type ? "border-[rgba(214,162,74,0.32)]" : ""}`}>
                  <div className="flex items-center gap-3 px-4 pt-4">
                    <DefaultAvatar name="Anonymous" size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-[var(--ink)]">
                          Anonymous
                        </span>
                        <span className="text-[11px] text-[var(--stone)]" aria-hidden="true">·</span>
                        <span className="truncate text-[12px] text-[var(--mute)]">{areaName(post.city_slug) || activeTopicName}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[var(--ash)]">
                        <span className="tag-chip">{post.tag || "General"}</span>
                        {post.alert_type && isPostAlertType(post.alert_type) ? (
                          <span className={`badge ${POST_ALERT_BADGE_CLASS[post.alert_type]}`}>
                            {POST_ALERT_LABELS[post.alert_type]}
                          </span>
                        ) : null}
                        <span>{relativeTime(post.created_at)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="px-4 pb-3 pt-3">
                    <h3 className="font-display text-[23px] leading-[1.18] text-[var(--ink)]">
                      {post.title}
                    </h3>
                    {post.body && (
                      <p className="mt-1.5 line-clamp-3 text-[14px] leading-relaxed text-[var(--body-text)]">
                        {post.body}
                      </p>
                    )}
                  </div>

                  {post.image_paths && post.image_paths.length > 0 && (
                    <div className="border-y border-[var(--hairline)] bg-[var(--surface-elevated)]">
                      <img
                        src={normalizeImageUrl(post.image_paths[0])}
                        alt={post.title || "Post attachment"}
                        className="max-h-[480px] w-full object-cover"
                        loading="lazy"
                        onError={(e) => { e.currentTarget.style.display = "none"; }}
                      />
                    </div>
                  )}

                  {post.poll ? (
                    <PollResults
                      question={post.poll.question}
                      options={
                        polls[post.poll.id]?.options ??
                        (post.poll.options ?? []).map((o) => ({ id: o.id, text: o.text, votes: 0, percent: 0 }))
                      }
                      totalVotes={polls[post.poll.id]?.totalVotes ?? 0}
                      closed={polls[post.poll.id]?.closed ?? false}
                      votedOptionId={votedPolls[post.poll.id] ?? null}
                      onVote={(optionId) => void handlePollVote(post.poll!.id, optionId)}
                    />
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={(e) => handleUpvote(post.id, e)}
                      className="action-pill gap-1.5"
                      aria-label={`${isLiked(post.id) ? "Unlike" : "Like"} post, ${getLikeCount(post.id)} likes`}
                    >
                      <Heart
                        className={`h-[18px] w-[18px] transition-colors ${isLiked(post.id) ? "fill-[#E11D48] text-[#E11D48]" : "fill-transparent text-[var(--ash)]"}`}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                      {getLikeCount(post.id) > 0 ? (
                        <span aria-live="polite" aria-atomic="true" className="tabular-nums text-[13px] font-medium text-[var(--ink)]">
                          {countLabel(getLikeCount(post.id), "like", "likes")}
                        </span>
                      ) : null}
                    </button>

                    <HelpfulButton
                      postId={post.id}
                      count={helpful[post.id]?.count ?? post.helpful_count ?? 0}
                      marked={helpful[post.id]?.marked ?? Boolean(post.helpful_marked)}
                      onToggle={handleHelpful}
                    />

                    {post.alert_type && isPostAlertType(post.alert_type) ? (
                      <button
                        type="button"
                        onClick={() => setReportTarget({ postId: post.id, title: post.title })}
                        className="action-pill gap-1.5 border-[rgba(217,106,96,0.32)] bg-[var(--accent-red-soft)] text-[var(--accent-red)]"
                        aria-label={`Report ${post.title} as a local alert`}
                      >
                        <Flag className="h-[17px] w-[17px]" strokeWidth={1.8} aria-hidden="true" />
                        <span className="text-[13px] font-medium">Report</span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => void toggleComments(post.id)}
                      className="action-pill gap-1.5"
                      aria-expanded={Boolean(expandedComments[post.id])}
                      aria-label={`${expandedComments[post.id] ? "Hide" : "Show"} comments for ${post.title}, ${commentsByPost[post.id]?.length ?? post.comment_count ?? 0} comments`}
                    >
                      <MessageSquare className="h-[18px] w-[18px] text-[var(--ash)]" strokeWidth={1.7} aria-hidden="true" />
                      {(commentsByPost[post.id]?.length ?? post.comment_count ?? 0) > 0 ? (
                        <span aria-live="polite" aria-atomic="true" className="text-[13px] font-medium">
                          {countLabel(commentsByPost[post.id]?.length ?? post.comment_count ?? 0, "comment", "comments")}
                        </span>
                      ) : null}
                    </button>

                    {post.mine ? (
                      <button
                        type="button"
                        onClick={() => void handleDeletePost(post.id)}
                        className="action-pill gap-1.5 border-[rgba(217,106,96,0.32)] bg-[var(--accent-red-soft)] text-[var(--accent-red)]"
                        aria-label={`Delete ${post.title}`}
                      >
                        <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
                        <span className="text-[13px] font-medium">Delete</span>
                      </button>
                    ) : null}

                    <SavePostButton
                      className="ml-auto"
                      post={{
                        id: post.id,
                        title: post.title,
                        body: post.body,
                        tag: post.tag || "General",
                        citySlug: post.city_slug || activeTopic,
                        imageUrl: post.image_paths?.[0] ? normalizeImageUrl(post.image_paths[0]) : null,
                      }}
                    />
                  </div>

                  {expandedComments[post.id] ? (
                    <div className="border-t border-[var(--hairline)] px-4 py-3">
                      <p className="text-[12px] font-medium text-[var(--mute)]">Comments</p>
                      {commentLoading[post.id] ? (
                        <div className="mt-2 space-y-2" role="status" aria-label="Loading comments">
                          {[0, 1, 2].map((row) => (
                            <div
                              key={row}
                              className="animate-pulse rounded-[12px] bg-[var(--surface-elevated)] px-3 py-2"
                            >
                              <div className="h-2.5 w-24 rounded bg-[var(--stone)]" />
                              <div className="mt-2 h-2.5 w-full rounded bg-[var(--stone)]" />
                            </div>
                          ))}
                        </div>
                      ) : commentErrors[post.id] ? (
                        <div className="mt-2 text-[13px] text-[var(--accent-red)]">
                          <p>{commentErrors[post.id]}</p>
                          <button
                            type="button"
                            onClick={() => void loadComments(post.id)}
                            className="mt-1 font-semibold text-[var(--accent)]"
                          >
                            Retry
                          </button>
                        </div>
                      ) : (commentsByPost[post.id] ?? []).length === 0 ? (
                        <p className="mt-2 text-[13px] text-[var(--ash)]">No comments yet. Start the discussion.</p>
                      ) : (
                        <div className="mt-2 space-y-2">
                          {(commentsByPost[post.id] ?? []).map((comment) => (
                            <div key={comment.id} className="rounded-[12px] bg-[var(--surface-elevated)] px-3 py-2">
                              <div className="flex items-center gap-2 text-[11px] text-[var(--ash)]">
                                <span className="font-medium text-[var(--ink)]">{comment.author || "Anonymous"}</span>
                                <span>{relativeTime(comment.created_at)}</span>
                              </div>
                              <p className="mt-1 text-[13px] leading-relaxed text-[var(--body-text)]">{comment.body}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="mt-3 flex items-center gap-2">
                        <input
                          type="text"
                          value={commentDrafts[post.id] ?? ""}
                          onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void submitComment(post.id);
                            }
                          }}
                          placeholder="Write a comment..."
                          className="field h-10 flex-1 rounded-full px-3 text-[13px]"
                        />
                        <button
                          type="button"
                          onClick={() => void submitComment(post.id)}
                          disabled={commentPosting[post.id] || !(commentDrafts[post.id] ?? "").trim()}
                          className="btn btn-primary h-10 rounded-full px-3"
                          aria-label="Post comment"
                        >
                          <Send className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Create Post sheet */}
      {createPostOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4"
          role="presentation"
          onClick={() => setCreatePostOpen(false)}
        >
          <div
            className="sheet-enter max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[var(--radius-xl)] border border-[var(--hairline)] bg-[var(--surface)] p-5 pb-[max(env(safe-area-inset-bottom),20px)] sm:rounded-[var(--radius-xl)] sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-post-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="create-post-title" className="text-h2">Create a post</h2>
                <p className="mt-1 text-[13px] text-[var(--mute)]">
                  Posting to <span className="text-[var(--body-text)]">{activeTopicName}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreatePostOpen(false)}
                aria-label="Close"
                className="btn btn-icon btn-secondary -mr-1 -mt-1 text-[var(--mute)]"
              >
                <X className="h-4 w-4" strokeWidth={1.8} />
              </button>
            </div>

            {errorMsg && (
              <div
                className="mt-4 rounded-[var(--radius-md)] border border-[rgba(217,106,96,0.28)] bg-[var(--accent-red-soft)] p-3 text-[13px] text-[var(--accent-red)]"
                role="alert"
              >
                <p>{errorMsg}</p>
                <button
                  type="button"
                  onClick={() => void handleCreatePost()}
                  disabled={posting}
                  className="mt-2 min-h-9 rounded-full border border-[rgba(217,106,96,0.4)] px-3 text-[12px] font-semibold text-[var(--accent-red)] disabled:opacity-60"
                >
                  {posting ? "Retrying..." : "Retry"}
                </button>
              </div>
            )}

            <form onSubmit={handleCreatePost} className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="post-tag" className="text-label block">
                  Category tag
                </label>
                <select
                  id="post-tag"
                  value={selectedTag}
                  onChange={(e) => setSelectedTag(e.target.value as PostTag)}
                  className="field"
                >
                  {POST_TAGS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                {showTagSuggestion && tagSuggestion ? (
                  <div className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[rgba(226,104,63,0.28)] bg-[var(--accent-ember-soft)] p-3">
                    <Lightbulb className="mt-0.5 h-4 w-4 flex-none text-[var(--accent-ember-ink)]" strokeWidth={1.7} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-[var(--ink)]">
                        Suggested tag: {tagSuggestion.tag}
                      </p>
                      <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--body-text)]">
                        {tagSuggestion.reason}
                      </p>
                      <button
                        type="button"
                        className="mt-1.5 text-[12px] font-medium text-[var(--accent-ember-ink)] hover:underline"
                        onClick={() => {
                          setSelectedTag(tagSuggestion.tag);
                        }}
                      >
                        Use {tagSuggestion.tag}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[12px] leading-relaxed text-[var(--ash)]">
                    Pick the closest tag so neighbours can find your post.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="post-alert-type" className="text-label block">
                  Alert type
                </label>
                <select
                  id="post-alert-type"
                  value={alertType ?? ""}
                  onChange={(e) => setAlertType((e.target.value || null) as PostAlertType | null)}
                  className="field"
                >
                  <option value="">No alert type</option>
                  {POST_ALERT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {POST_ALERT_LABELS[t]}
                    </option>
                  ))}
                </select>
                <p className="text-[12px] leading-relaxed text-[var(--ash)]">
                  Optional. Use it for local alerts like water cuts or road closures.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="post-title" className="text-label block">
                  Title
                </label>
                <input
                  id="post-title"
                  type="text"
                  value={postTitle}
                  onChange={(e) => setPostTitle(e.target.value)}
                  placeholder="What's on your mind?"
                  maxLength={120}
                  required
                  className="field"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="post-body" className="text-label block">
                  Body
                </label>
                <textarea
                  id="post-body"
                  value={postBody}
                  onChange={(e) => setPostBody(e.target.value)}
                  placeholder="Share details, context, or ask a question…"
                  rows={4}
                  required
                  className="field"
                />
              </div>

              <div className="space-y-1.5">
                <p className="text-label">Preview</p>
                <div className="rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-3">
                  <div className="flex items-center gap-2.5">
                    <DefaultAvatar name="Anonymous" size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-[var(--ink)]">Anonymous</p>
                      <p className="truncate text-[12px] text-[var(--mute)]">{activeTopicName}</p>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[var(--ash)]">
                    <span className="tag-chip">{selectedTag}</span>
                    <span>Just now</span>
                  </div>
                  <h3 className="mt-2 font-display text-[19px] leading-[1.2] text-[var(--ink)]">
                    {postTitle.trim() || "Your title will appear here"}
                  </h3>
                  <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-[var(--body-text)]">
                    {postBody.trim() || "Add a few details so neighbours know what you need."}
                  </p>
                </div>
              </div>

              <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--hairline)] bg-[var(--surface-elevated)] p-3">
                <button
                  type="button"
                  onClick={() => setPollEnabled((v) => !v)}
                  className="btn btn-outline min-h-[40px] w-full justify-center text-[13px]"
                  aria-pressed={pollEnabled}
                >
                  Add poll
                </button>

                {pollEnabled ? (
                  <div className="space-y-2">
                    <label htmlFor="poll-question" className="text-label block">
                      Poll question
                    </label>
                    <input
                      id="poll-question"
                      type="text"
                      value={pollQuestion}
                      onChange={(e) => setPollQuestion(e.target.value)}
                      placeholder="Ask the community…"
                      maxLength={160}
                      className="field"
                    />

                    {pollOptions.map((option, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={option}
                          onChange={(e) => setPollOptions((prev) => prev.map((o, i) => (i === index ? e.target.value : o)))}
                          placeholder={`Option ${index + 1}`}
                          maxLength={120}
                          className="field"
                        />
                        {pollOptions.length > 2 ? (
                          <button
                            type="button"
                            onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== index))}
                            aria-label={`Remove option ${index + 1}`}
                            className="btn btn-icon btn-secondary min-h-[40px] min-w-[40px] px-0 text-[var(--mute)]"
                          >
                            <X className="h-3.5 w-3.5" strokeWidth={1.8} />
                          </button>
                        ) : null}
                      </div>
                    ))}

                    {pollOptions.length < 4 ? (
                      <button
                        type="button"
                        onClick={() => setPollOptions((prev) => [...prev, ""])}
                        className="btn btn-tertiary min-h-[38px] text-[12px]"
                      >
                        Add option
                      </button>
                    ) : null}
                    <p className="text-[11px] leading-relaxed text-[var(--ash)]">
                      Polls stay open for 24 hours and stay anonymous.
                    </p>
                  </div>
                ) : null}
              </div>

              {imagePreviews.length > 0 && (
                <div className="grid grid-cols-4 gap-2">
                  {imagePreviews.map((url, index) => (
                    <div
                      key={index}
                      className="relative aspect-square overflow-hidden rounded-[var(--radius-md)] border border-[var(--hairline)]"
                    >
                      <img src={url} alt="Attached preview" className="h-full w-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeImage(index)}
                        aria-label="Remove image"
                        className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-[var(--radius-xs)] bg-black/70 text-[var(--ink)]"
                      >
                        <X className="h-3 w-3" strokeWidth={2} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] pt-4">
                <label
                  className={`btn btn-outline cursor-pointer text-[13px] ${
                    selectedImages.length >= 4 ? "pointer-events-none opacity-50" : ""
                  }`}
                >
                  <ImageIcon className="h-4 w-4" strokeWidth={1.8} />
                  <span>Add images ({selectedImages.length}/4)</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={selectedImages.length >= 4}
                    onChange={handleImageSelect}
                    className="hidden"
                  />
                </label>

                <button
                  type="submit"
                  disabled={
                    posting ||
                    !postTitle.trim() ||
                    !postBody.trim() ||
                    (pollEnabled && (pollQuestion.trim().length === 0 || pollOptions.filter((o) => o.trim().length > 0).length < 2))
                  }
                  className="btn btn-primary min-w-[132px]"
                >
                  {posting ? "Publishing…" : "Publish post"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {reportTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4"
          role="presentation"
          onClick={() => setReportTarget(null)}
        >
          <div
            className="sheet-enter max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[var(--radius-xl)] border border-[var(--hairline)] bg-[var(--surface)] p-5 pb-[max(env(safe-area-inset-bottom),20px)] sm:rounded-[var(--radius-xl)] sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-post-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="report-post-title" className="text-h2">Report this post</h2>
                <p className="mt-1 text-[13px] text-[var(--mute)]">Send it to the moderation team.</p>
              </div>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                aria-label="Close"
                className="btn btn-icon btn-secondary -mr-1 -mt-1 text-[var(--mute)]"
              >
                <X className="h-4 w-4" strokeWidth={1.8} />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              <label className="block text-label" htmlFor="report-reason">
                Reason
              </label>
              <select
                id="report-reason"
                className="field"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
              >
                <option value="harassment">Harassment</option>
                <option value="hate">Hate</option>
                <option value="spam">Spam</option>
                <option value="personal-information">Personal info</option>
                <option value="violence">Violence</option>
                <option value="other">Other</option>
              </select>

              <label className="block text-label" htmlFor="report-details">
                Details
              </label>
              <textarea
                id="report-details"
                className="field"
                rows={3}
                maxLength={500}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Add context if needed. Keep it short."
              />

              {reportNotice ? (
                <p className="rounded-[var(--radius-md)] border border-[rgba(134,176,141,0.28)] bg-[var(--accent-green-soft)] p-3 text-[13px] text-[var(--accent-green)]" role="status">
                  {reportNotice}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" className="btn btn-secondary" onClick={() => setReportTarget(null)} disabled={reportBusy}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void submitPostReport()} disabled={reportBusy}>
                  {reportBusy ? "Submitting..." : "Submit report"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      <ToastViewport toast={toast} onDismiss={dismiss} />
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] flex-1 items-center justify-center bg-[var(--canvas)]">
          <div className="h-7 w-7 animate-[spin_1s_linear_infinite] rounded-full border-2 border-[var(--hairline-strong)] border-t-[var(--ink)]" />
        </div>
      }
    >
      <HomeContent />
    </Suspense>
  );
}
