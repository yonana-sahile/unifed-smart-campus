import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Play,
  Tv,
  Plus,
  Trash2,
  Heart,
  Eye,
  Calendar,
  Tag,
  Share2,
  Check,
  X,
  Sparkles,
  ExternalLink,
  ShieldCheck,
  Video,
  Film,
  Award,
  Filter,
  Maximize2,
  Lock,
  KeyRound,
  UserCheck,
  AlertCircle,
  LogOut,
  Upload,
  FileVideo
} from "lucide-react";
import type { CampusMediaPost } from "../types";
import { CampusDatabase } from "../services/api";
import { ForgotPasswordModal } from "./ForgotPasswordModal";

// ✅ DEFAULT FALLBACK VIDEOS – shown when API returns empty or fails
const DEFAULT_MEDIA_POSTS: CampusMediaPost[] = [
  {
    id: "default_video_1",
    title: "Welcome to Mekdela Amba University – Smart Campus Tour",
    description: "Take a virtual tour of the Tulu Awlia main campus, featuring state‑of‑the‑art laboratories, libraries, and student hubs.",
    category: "CAMPUS_NEWS",
    videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    thumbnailUrl: "https://images.unsplash.com/photo-1541339907198-e08756dedf3f?w=800&auto=format&fit=crop&q=80",
    postedBy: "MAU ICT Directorate",
    authorRole: "ADMIN",
    postedAt: new Date().toISOString(),
    duration: "04:20",
    viewsCount: 1200,
    likesCount: 85,
    featured: true,
    tags: ["CampusTour", "MAU", "SmartCampus"]
  },
  {
    id: "default_video_2",
    title: "2026 Graduation Ceremony – Highlights",
    description: "A recap of the 25th commencement ceremony, with speeches from the university president and distinguished guests.",
    category: "GRADUATION_CEREMONY",
    videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    thumbnailUrl: "https://images.unsplash.com/photo-1523580494863-6f3031224c94?w=800&auto=format&fit=crop&q=80",
    postedBy: "University Media Directorate",
    authorRole: "ADMIN",
    postedAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    duration: "12:30",
    viewsCount: 3400,
    likesCount: 210,
    featured: false,
    tags: ["Graduation2026", "MAU", "Ceremony"]
  },
  {
    id: "default_video_3",
    title: "AI & Tech Expo 2026 – Student Innovations",
    description: "Students showcase their AI‑powered projects, from agricultural drones to smart classroom assistants.",
    category: "TECH_EXPO",
    videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    thumbnailUrl: "https://images.unsplash.com/photo-1531482615713-2afd69097998?w=800&auto=format&fit=crop&q=80",
    postedBy: "College of Informatics",
    authorRole: "ADMIN",
    postedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    duration: "08:15",
    viewsCount: 890,
    likesCount: 67,
    featured: false,
    tags: ["AI", "TechExpo", "Innovation"]
  }
];

// ✅ Helper: derive backend origin from the API base URL so we can turn
// relative "/media/..." paths into full URLs the <video> tag can fetch.
const BACKEND_ORIGIN = (() => {
const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api';
  try {
    return new URL(apiBase).origin; // e.g. "http://localhost:8000"
  } catch {
    return 'http://localhost:8000';
  }
})();

// ✅ Converts any video URL (relative or absolute) into a playable URL.
const resolveVideoSrc = (url: string): string => {
  if (!url) return url;
  if (/^(https?:|blob:|data:)/i.test(url)) return url;
  if (url.startsWith('/')) return `${BACKEND_ORIGIN}${url}`;
  return `${BACKEND_ORIGIN}/${url}`;
};

// ✅ Detects whether a URL points to a direct video file the browser can
// play natively (vs a YouTube page, or some arbitrary web URL).
const isDirectVideoFile = (url: string): boolean => {
  if (!url) return false;
  const clean = url.split('?')[0].split('#')[0].toLowerCase();
  return (
    url.startsWith("blob:") ||
    clean.endsWith(".mp4") ||
    clean.endsWith(".webm") ||
    clean.endsWith(".ogg") ||
    clean.endsWith(".ogv") ||
    clean.endsWith(".mov") ||
    clean.endsWith(".m4v") ||
    clean.includes("/media/")
  );
};

// ✅ Safely parse a tags value that may arrive as:
//   - a real array (from JSON responses)
//   - a JSON-encoded string (from multipart responses where DRF stringifies it)
//   - undefined / null
const safeParseTags = (raw: any): string[] => {
  if (Array.isArray(raw)) return raw.filter((t) => typeof t === "string");
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((t) => typeof t === "string");
    } catch {
      // Not JSON – treat as a single tag if non-empty
      return raw.trim() ? [raw.trim()] : [];
    }
  }
  return [];
};

// ✅ Normalizes a raw post from the Django backend (snake_case → camelCase).
// ✅ FIX: Django's CampusMediaPost model has BOTH `video_url` (a URLField,
// empty when a file is uploaded) and `video_file` (the actual uploaded
// file). We must fall back to `video_file` when `video_url` is empty,
// otherwise the frontend sees an empty string and never renders a
// <video> tag — showing the "Simulated Stream" placeholder instead.
const normalizeMediaPost = (raw: any): CampusMediaPost => ({
  id: String(raw?.id ?? ""),
  title: raw?.title ?? "",
  description: raw?.description ?? "",
  category: raw?.category ?? "CAMPUS_NEWS",
  videoUrl:
    raw?.videoUrl ||
    raw?.video_url ||
    raw?.video_file ||
    "",
  thumbnailUrl: raw?.thumbnailUrl ?? raw?.thumbnail_url ?? "",
  postedBy: raw?.postedBy ?? raw?.posted_by ?? "University Media Directorate",
  authorRole: raw?.authorRole ?? raw?.author_role ?? "ADMIN",
  postedAt: raw?.postedAt ?? raw?.posted_at ?? new Date().toISOString(),
  duration: raw?.duration ?? "00:00",
  viewsCount: Number(raw?.viewsCount ?? raw?.views_count ?? 0) || 0,
  likesCount: Number(raw?.likesCount ?? raw?.likes_count ?? 0) || 0,
  featured: Boolean(raw?.featured ?? false),
  tags: safeParseTags(raw?.tags),
});

interface CampusMediaBroadcastProps {
  onAdminPostClick?: () => void;
}

export const CampusMediaBroadcast: React.FC<CampusMediaBroadcastProps> = ({
  onAdminPostClick
}) => {
  const [posts, setPosts] = useState<CampusMediaPost[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [activeVideo, setActiveVideo] = useState<CampusMediaPost | null>(null);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [likedPosts, setLikedPosts] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Admin Auth State
  const [isMediaAdminAuth, setIsMediaAdminAuth] = useState(false);
  const [adminUsername, setAdminUsername] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [adminError, setAdminError] = useState("");
  const [adminVerifying, setAdminVerifying] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [verifiedAdminName, setVerifiedAdminName] = useState("");

  // New Post Form State
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<CampusMediaPost["category"]>("CAMPUS_NEWS");
  const [videoUrl, setVideoUrl] = useState("");
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [duration, setDuration] = useState("08:30");
  const [tagsInput, setTagsInput] = useState("");
  const [isFeatured, setIsFeatured] = useState(false);
  const [posterName, setPosterName] = useState("");
  const [formSuccess, setFormSuccess] = useState(false);

  // ✅ Local file upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>("");

  // ✅ Load posts from API with fallback + normalization
  const loadPosts = async () => {
    try {
      setLoading(true);
      const raw: any = await CampusDatabase.getMediaPosts();

      // ✅ Unwrap DRF pagination envelope if present
      const arr: any[] = Array.isArray(raw)
        ? raw
        : (Array.isArray(raw?.results) ? raw.results : []);

      // ✅ Normalize every post from snake_case → camelCase
      const data: CampusMediaPost[] = arr.map(normalizeMediaPost);

      if (data.length > 0) {
        setPosts(data);
        localStorage.setItem("mau_media_posts_cache", JSON.stringify(data));
      } else {
        setPosts(DEFAULT_MEDIA_POSTS);
        localStorage.setItem("mau_media_posts_cache", JSON.stringify(DEFAULT_MEDIA_POSTS));
      }
    } catch (err) {
      console.error("Failed to load media posts:", err);
      const cached = localStorage.getItem("mau_media_posts_cache");
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          setPosts(Array.isArray(parsed) ? parsed.map(normalizeMediaPost) : DEFAULT_MEDIA_POSTS);
        } catch { setPosts(DEFAULT_MEDIA_POSTS); }
      } else {
        setPosts(DEFAULT_MEDIA_POSTS);
      }
    } finally {
      setLoading(false);
    }
  };

  // Load on mount
  useEffect(() => {
    loadPosts();
  }, []);

  // ✅ Authenticate admin with real JWT login only.
  const handleAdminVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError("");
    setAdminVerifying(true);

    const cleanUser = adminUsername.trim();
    const cleanPass = adminPassword.trim();
    const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api').replace(/\/$/, '');
    try {
      const response = await fetch(`${API_BASE}/token/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: cleanUser,
          password: cleanPass
        })
      });

      if (!response.ok) {
        setAdminError("Invalid admin credentials. Please check your username and password.");
        return;
      }

      const data = await response.json();
      const user = data.user;

      // ✅ Only ADMIN / superuser accounts may proceed
      if (!user || !(user.role === 'ADMIN' || user.is_superuser)) {
        setAdminError("This account does not have admin privileges.");
        return;
      }

      localStorage.setItem('access_token', data.access);
      localStorage.setItem('refresh_token', data.refresh);

      setVerifiedAdminName(user.full_name || user.username || cleanUser);
      setPosterName(user.full_name || user.username || "University Media Directorate");
      setIsMediaAdminAuth(true);
      setAdminPassword("");
    } catch (err) {
      console.error("Failed to verify admin:", err);
      setAdminError("Unable to connect to server. Please try again.");
    } finally {
      setAdminVerifying(false);
    }
  };

  // ✅ Log out of the admin session
  const handleAdminLock = () => {
    setIsMediaAdminAuth(false);
    setVerifiedAdminName("");
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
  };

  // ✅ Handle local file selection – no blob URL, just store file
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("video/")) {
      alert("Please select a valid video file (MP4, WebM, etc.)");
      return;
    }

    if (file.size > 200 * 1024 * 1024) {
      alert("File size exceeds 200MB limit. Please choose a smaller video.");
      return;
    }

    setSelectedFile(file);
    setSelectedFileName(file.name);
    setVideoUrl("");
  };

  // ✅ Clear selected file
  const handleClearFile = () => {
    setSelectedFile(null);
    setSelectedFileName("");
    const fileInput = document.getElementById("videoFileInput") as HTMLInputElement;
    if (fileInput) fileInput.value = "";
  };

  // ✅ Like handler — skip API for client-only fallback posts
  const handleLike = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();

    if (id.startsWith("default_")) {
      setPosts(prev =>
        prev.map(p =>
          p.id === id && !likedPosts[id] ? { ...p, likesCount: (p.likesCount ?? 0) + 1 } : p
        )
      );
      setLikedPosts(prev => ({ ...prev, [id]: true }));
      return;
    }

    try {
      const result: any = await CampusDatabase.toggleMediaLike(id);
      // ✅ Normalize: backend returns { likes_count }, not { likesCount }
      const newCount = Number(result?.likesCount ?? result?.likes_count ?? 0) || 0;
      setPosts(prev =>
        prev.map(p =>
          p.id === id ? { ...p, likesCount: newCount } : p
        )
      );
      setLikedPosts(prev => ({ ...prev, [id]: true }));
    } catch (err) {
      console.error("Failed to like post:", err);
    }
  };

  // ✅ Watch handler — skip views API for client-only fallback posts
  const handleWatch = async (post: CampusMediaPost) => {
    if (post.id.startsWith("default_")) {
      setActiveVideo(post);
      return;
    }

    try {
      await CampusDatabase.incrementMediaViews(post.id);
      setActiveVideo(post);
      loadPosts();
    } catch (err) {
      console.error("Failed to increment views:", err);
      setActiveVideo(post);
    }
  };

  // Share handler
  const handleShare = (post: CampusMediaPost, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(window.location.href);
    setCopiedId(post.id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  // ✅ Delete handler — skip API for client-only fallback posts
  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();

    if (id.startsWith("default_")) {
      if (confirm("Remove this sample broadcast from view?")) {
        setPosts(prev => prev.filter(p => p.id !== id));
        if (activeVideo?.id === id) {
          setActiveVideo(null);
        }
      }
      return;
    }

    if (confirm("Are you sure you want to remove this official broadcast from the public campus screen?")) {
      try {
        await CampusDatabase.deleteMediaPost(id);
        loadPosts();
        if (activeVideo?.id === id) {
          setActiveVideo(null);
        }
      } catch (err) {
        console.error("Failed to delete post:", err);
        alert("Failed to delete media post. Please try again.");
      }
    }
  };

  // ✅ Create post handler – multipart when file selected, otherwise JSON
  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || (!videoUrl.trim() && !selectedFile)) return;

    const tags = tagsInput
      .split(",")
      .map((t) => t.trim().replace(/^#/, ""))
      .filter((t) => t.length > 0);

    const defaultThumbs: Record<string, string> = {
      GRADUATION_CEREMONY: "https://images.unsplash.com/photo-1523580494863-6f3031224c94?w=800&auto=format&fit=crop&q=80",
      PRESIDENTIAL_ADDRESS: "https://images.unsplash.com/photo-1577495508048-b635879837f1?w=800&auto=format&fit=crop&q=80",
      TECH_EXPO: "https://images.unsplash.com/photo-1531482615713-2afd69097998?w=800&auto=format&fit=crop&q=80",
      RESEARCH_INNOVATION: "https://images.unsplash.com/photo-1507668077129-56e32842fceb?w=800&auto=format&fit=crop&q=80",
      CAMPUS_NEWS: "https://images.unsplash.com/photo-1541339907198-e08756dedf3f?w=800&auto=format&fit=crop&q=80",
      STUDENT_LIFE: "https://images.unsplash.com/photo-1523240795612-9a054b0db644?w=800&auto=format&fit=crop&q=80"
    };

    const finalThumb = thumbnailUrl.trim() || defaultThumbs[category] || defaultThumbs.CAMPUS_NEWS;

    const postData = {
      title: title.trim(),
      description: description.trim() || "Official Mekdela Amba University media broadcast and documentary stream.",
      category,
      thumbnailUrl: finalThumb,
      postedBy: posterName.trim() || verifiedAdminName || "University Media Directorate",
      authorRole: "ADMIN",
      duration: duration.trim() || "10:00",
      featured: isFeatured,
      tags: tags.length > 0 ? tags : ["MAU", "CampusLive", "Ethiopia"]
    };

    try {
      if (selectedFile) {
        const formData = new FormData();
        formData.append('title', postData.title);
        formData.append('description', postData.description);
        formData.append('category', postData.category);
        formData.append('thumbnail_url', postData.thumbnailUrl);
        formData.append('posted_by', postData.postedBy);
        formData.append('author_role', postData.authorRole);
        formData.append('duration', postData.duration);
        formData.append('featured', String(postData.featured));
        formData.append('tags', JSON.stringify(postData.tags));
        formData.append('video_file', selectedFile);

        await CampusDatabase.uploadMediaPost(formData);
      } else {
        await CampusDatabase.addMediaPost({
          ...postData,
          videoUrl: videoUrl.trim()
        });
      }

      setFormSuccess(true);
      loadPosts();
      setTimeout(() => {
        setFormSuccess(false);
        setShowAdminModal(false);
        setTitle("");
        setDescription("");
        setVideoUrl("");
        setThumbnailUrl("");
        setTagsInput("");
        setIsFeatured(false);
        setSelectedFile(null);
        setSelectedFileName("");
        const fileInput = document.getElementById("videoFileInput") as HTMLInputElement;
        if (fileInput) fileInput.value = "";
      }, 1200);
    } catch (err: any) {
      console.error("Failed to create post:", err);
      console.error(
        "Server validation details:",
        JSON.stringify(err?.response?.data, null, 2)
      );
      if (err?.response?.status === 401) {
        alert("Your admin session has expired or is invalid. Please log in again.");
        handleAdminLock();
      } else {
        alert("Failed to publish video. Please try again.");
      }
    }
  };

  const categories = [
    { id: "ALL", label: "All Broadcasts", amharic: "ሁሉም ቪዲዮዎች" },
    { id: "GRADUATION_CEREMONY", label: "Graduations", amharic: "የምረቃ ስነ-ስርዓት" },
    { id: "PRESIDENTIAL_ADDRESS", label: "Presidential", amharic: "የፕሬዝዳንት ንግግር" },
    { id: "TECH_EXPO", label: "Tech Expo & AI", amharic: "የቴክኖሎጂ አውደ-ርዕይ" },
    { id: "RESEARCH_INNOVATION", label: "Research", amharic: "ምርምርና ፈጠራ" },
    { id: "STUDENT_LIFE", label: "Campus Life", amharic: "የተማሪዎች ቆይታ" },
  ];

  const filteredPosts =
    selectedCategory === "ALL"
      ? posts
      : posts.filter((p) => p.category === selectedCategory);

  const featuredPost = posts.find((p) => p.featured) || posts[0];

  const getCategoryBadge = (cat: CampusMediaPost["category"]) => {
    switch (cat) {
      case "GRADUATION_CEREMONY":
        return { label: "Graduation", color: "bg-amber-500/20 text-amber-300 border-amber-500/40" };
      case "PRESIDENTIAL_ADDRESS":
        return { label: "Presidential", color: "bg-purple-500/20 text-purple-300 border-purple-500/40" };
      case "TECH_EXPO":
        return { label: "Tech Expo & AI", color: "bg-cyan-500/20 text-cyan-300 border-cyan-500/40" };
      case "RESEARCH_INNOVATION":
        return { label: "Research", color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" };
      case "STUDENT_LIFE":
        return { label: "Campus Life", color: "bg-rose-500/20 text-rose-300 border-rose-500/40" };
      default:
        return { label: "Campus News", color: "bg-blue-500/20 text-blue-300 border-blue-500/40" };
    }
  };

  if (loading) {
    return (
      <section className="w-full relative py-12 px-4 sm:px-8 overflow-hidden">
        <div className="max-w-7xl mx-auto space-y-8">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-300/80 dark:border-slate-800/80 pb-6">
            <div className="space-y-2">
              <div className="h-6 w-48 bg-slate-200 dark:bg-slate-700 rounded-full animate-pulse" />
              <div className="h-8 w-64 bg-slate-200 dark:bg-slate-700 rounded-lg animate-pulse" />
              <div className="h-4 w-96 bg-slate-200 dark:bg-slate-700 rounded animate-pulse" />
            </div>
            <div className="h-10 w-48 bg-slate-200 dark:bg-slate-700 rounded-xl animate-pulse" />
          </div>
          <div className="h-64 w-full bg-slate-200 dark:bg-slate-700 rounded-3xl animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-64 bg-slate-200 dark:bg-slate-700 rounded-2xl animate-pulse" />
            ))}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section id="campus-media-screen" className="w-full relative py-12 px-4 sm:px-8 overflow-hidden">
      <div className="max-w-7xl mx-auto space-y-8">

        {/* Screen Header Bar */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-300/80 dark:border-slate-800/80 pb-6">
          <div className="space-y-2">
            <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-amber-500/10 dark:bg-amber-500/20 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-semibold">
              <Tv className="w-3.5 h-3.5 text-amber-500 animate-pulse" />
              <span>MAU Digital Broadcast Network • የዩኒቨርሲቲው የሚዲያ ስክሪን</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-display font-black text-slate-900 dark:text-white tracking-tight">
              Official Campus Video & Media Screen
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Live convocation broadcasts, presidential keynotes, student tech innovations, and academic documentaries straight from Tulu Awliya and Masha Campuses.
            </p>
          </div>

          <div className="flex items-center space-x-3 shrink-0">
            <button
              onClick={() => {
                setShowAdminModal(true);
                onAdminPostClick?.();
              }}
              className="px-4 py-2.5 bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-600 hover:from-amber-600 hover:to-yellow-600 text-slate-950 font-bold text-xs rounded-xl shadow-md hover:shadow-lg transition-all flex items-center space-x-2 cursor-pointer group"
            >
              <div className="w-5 h-5 rounded-md bg-slate-950/20 flex items-center justify-center">
                <Plus className="w-3.5 h-3.5 text-slate-950 group-hover:scale-110 transition" />
              </div>
              <span>Admin: Post New Video / አዲስ ቪዲዮ ይለጥፉ</span>
            </button>
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="flex items-center space-x-2 overflow-x-auto pb-2 scrollbar-thin">
          <Filter className="w-4 h-4 text-slate-400 shrink-0 mr-1" />
          {categories.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelectedCategory(c.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition cursor-pointer flex items-center space-x-1.5 ${
                selectedCategory === c.id
                  ? "bg-slate-900 text-white dark:bg-amber-400 dark:text-slate-950 shadow-sm font-bold"
                  : "bg-white/80 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700"
              }`}
            >
              <span>{c.label}</span>
              <span className="text-[10px] opacity-70">({c.amharic})</span>
            </button>
          ))}
        </div>

        {/* Featured Video Cinema Screen */}
        {featuredPost && (
          <div className="relative rounded-3xl overflow-hidden bg-slate-950 border border-slate-800 shadow-2xl group">
            <div className="grid grid-cols-1 lg:grid-cols-12">
              <div className="lg:col-span-7 relative aspect-video bg-black flex items-center justify-center overflow-hidden">
                <img
                  src={featuredPost.thumbnailUrl}
                  alt={featuredPost.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700 opacity-80"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-transparent" />
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-transparent to-slate-950/80 hidden lg:block" />

                <button
                  onClick={() => handleWatch(featuredPost)}
                  className="absolute z-10 w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-gradient-to-tr from-amber-500 to-yellow-400 text-slate-950 flex items-center justify-center shadow-2xl hover:scale-110 active:scale-95 transition cursor-pointer group/play"
                  title="Watch Broadcast"
                >
                  <Play className="w-8 h-8 fill-slate-950 ml-1 group-hover/play:scale-110 transition" />
                </button>

                <div className="absolute bottom-4 left-4 z-10 px-2.5 py-1 rounded-md bg-black/80 backdrop-blur-md text-white text-xs font-mono font-bold flex items-center space-x-1.5 border border-white/20">
                  <Film className="w-3 h-3 text-amber-400" />
                  <span>{featuredPost.duration}</span>
                </div>

                <div className="absolute top-4 left-4 z-10 px-3 py-1 rounded-full bg-red-600 text-white text-[11px] font-bold tracking-wider uppercase flex items-center space-x-1.5 shadow-lg animate-pulse">
                  <span className="w-2 h-2 rounded-full bg-white" />
                  <span>FEATURED BROADCAST</span>
                </div>
              </div>

              <div className="lg:col-span-5 p-6 sm:p-8 flex flex-col justify-between space-y-4 bg-gradient-to-b from-slate-900 to-slate-950 text-white">
                <div className="space-y-3">
                  <div className="flex items-center space-x-2">
                    <span className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold border ${getCategoryBadge(featuredPost.category).color}`}>
                      {getCategoryBadge(featuredPost.category).label}
                    </span>
                    <span className="text-xs text-slate-400 flex items-center space-x-1">
                      <Calendar className="w-3 h-3" />
                      <span>{new Date(featuredPost.postedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
                    </span>
                  </div>

                  <h3 className="text-lg sm:text-xl font-display font-bold text-white leading-snug group-hover:text-amber-400 transition">
                    {featuredPost.title}
                  </h3>

                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed line-clamp-4">
                    {featuredPost.description}
                  </p>

                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {(featuredPost.tags ?? []).map((t, idx) => (
                      <span key={idx} className="text-[10px] text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded font-mono">
                        #{t}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="border-t border-slate-800 pt-4 flex items-center justify-between">
                  <div className="flex items-center space-x-4 text-xs text-slate-400">
                    <span className="flex items-center space-x-1.5">
                      <Eye className="w-4 h-4 text-blue-400" />
                      <span>{(featuredPost.viewsCount ?? 0).toLocaleString()} views</span>
                    </span>
                    <button
                      onClick={(e) => handleLike(featuredPost.id, e)}
                      className={`flex items-center space-x-1.5 transition cursor-pointer ${
                        likedPosts[featuredPost.id] ? "text-rose-500 font-bold" : "hover:text-rose-400"
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${likedPosts[featuredPost.id] ? "fill-rose-500" : ""}`} />
                      <span>{(featuredPost.likesCount ?? 0) + (likedPosts[featuredPost.id] ? 1 : 0)}</span>
                    </button>
                  </div>

                  <button
                    onClick={() => handleWatch(featuredPost)}
                    className="px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center space-x-1.5 transition shadow cursor-pointer"
                  >
                    <span>Watch Now</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Video Grid Section */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center space-x-2">
              <Video className="w-5 h-5 text-amber-500" />
              <span>Campus Video Library ({filteredPosts.length})</span>
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              Showing official broadcasts
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredPosts.map((post) => {
              const badge = getCategoryBadge(post.category);
              return (
                <div
                  key={post.id}
                  onClick={() => handleWatch(post)}
                  className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800/90 rounded-2xl overflow-hidden shadow-xs hover:shadow-xl transition-all duration-300 flex flex-col group cursor-pointer hover:-translate-y-1"
                >
                  <div className="relative aspect-video bg-slate-950 overflow-hidden">
                    <img
                      src={post.thumbnailUrl}
                      alt={post.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20" />

                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                      <div className="w-12 h-12 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center shadow-lg transform group-hover:scale-110 transition">
                        <Play className="w-6 h-6 fill-slate-950 ml-0.5" />
                      </div>
                    </div>

                    <div className="absolute top-2.5 left-2.5">
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border backdrop-blur-md ${badge.color}`}>
                        {badge.label}
                      </span>
                    </div>

                    <div className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded bg-black/80 text-white text-[11px] font-mono font-bold">
                      {post.duration}
                    </div>

                    <button
                      onClick={(e) => handleDelete(post.id, e)}
                      title="Delete Video (Admin)"
                      className="absolute top-2.5 right-2.5 w-7 h-7 rounded-lg bg-black/60 hover:bg-rose-600 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition shadow cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                    <div className="space-y-2">
                      <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm leading-snug line-clamp-2 group-hover:text-primary dark:group-hover:text-amber-400 transition">
                        {post.title}
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {post.description}
                      </p>
                    </div>

                    <div className="border-t border-slate-100 dark:border-slate-800/80 pt-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <div className="flex items-center space-x-3">
                        <span className="flex items-center space-x-1">
                          <Eye className="w-3.5 h-3.5 text-slate-400" />
                          <span>{post.viewsCount ?? 0}</span>
                        </span>
                        <button
                          onClick={(e) => handleLike(post.id, e)}
                          className={`flex items-center space-x-1 hover:text-rose-500 transition cursor-pointer ${
                            likedPosts[post.id] ? "text-rose-500 font-bold" : ""
                          }`}
                        >
                          <Heart className={`w-3.5 h-3.5 ${likedPosts[post.id] ? "fill-rose-500" : ""}`} />
                          <span>{(post.likesCount ?? 0) + (likedPosts[post.id] ? 1 : 0)}</span>
                        </button>
                      </div>

                      <button
                        onClick={(e) => handleShare(post, e)}
                        className="hover:text-slate-800 dark:hover:text-slate-200 transition cursor-pointer flex items-center space-x-1"
                        title="Copy Link"
                      >
                        {copiedId === post.id ? (
                          <span className="text-emerald-500 font-bold flex items-center space-x-0.5 text-[11px]">
                            <Check className="w-3 h-3" />
                            <span>Copied!</span>
                          </span>
                        ) : (
                          <Share2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* VIDEO PLAYER MODAL */}
      <AnimatePresence>
        {activeVideo && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/90 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-slate-800 rounded-3xl max-w-4xl w-full shadow-2xl overflow-hidden flex flex-col font-sans max-h-[92vh]"
            >
              <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-white">
                <div className="flex items-center space-x-2.5 overflow-hidden">
                  <span className={`px-2.5 py-0.5 rounded text-[10px] font-bold border ${getCategoryBadge(activeVideo.category).color}`}>
                    {getCategoryBadge(activeVideo.category).label}
                  </span>
                  <h3 className="font-bold text-sm sm:text-base text-slate-100 truncate">
                    {activeVideo.title}
                  </h3>
                </div>
                <button
                  onClick={() => setActiveVideo(null)}
                  className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition cursor-pointer shrink-0 ml-2"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="relative aspect-video bg-black w-full">
                {(activeVideo.videoUrl ?? "").includes("youtube.com") || (activeVideo.videoUrl ?? "").includes("youtu.be") ? (
                  <iframe
                    src={
                      activeVideo.videoUrl.includes("embed")
                        ? activeVideo.videoUrl
                        : `https://www.youtube-nocookie.com/embed/${activeVideo.videoUrl.split("v=")[1]?.split("&")[0] || ""}?autoplay=1`
                    }
                    title={activeVideo.title}
                    className="w-full h-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : (
                  <div className="relative w-full h-full flex items-center justify-center bg-slate-950">
                    {isDirectVideoFile(activeVideo.videoUrl) ? (
                      <video
                        key={activeVideo.id}
                        src={resolveVideoSrc(activeVideo.videoUrl)}
                        poster={activeVideo.thumbnailUrl}
                        controls
                        autoPlay
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-contain bg-black"
                      >
                        Your browser does not support the video tag.
                      </video>
                    ) : (
                      <>
                        <img
                          src={activeVideo.thumbnailUrl}
                          alt={activeVideo.title}
                          className="w-full h-full object-cover opacity-60"
                        />
                        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-3 bg-black/60">
                          <div className="w-16 h-16 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center shadow-lg">
                            <Play className="w-8 h-8 fill-slate-950 ml-1" />
                          </div>
                          <p className="text-xs text-slate-300 max-w-md">
                            Simulated High-Definition University Optical Network Stream. Video stream configured for campus intranet.
                          </p>
                          <a
                            href={resolveVideoSrc(activeVideo.videoUrl)}
                            target="_blank"
                            rel="noreferrer"
                            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition flex items-center space-x-1.5"
                          >
                            <span>Open Direct Media Link</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="p-4 sm:p-6 bg-slate-900 text-slate-300 space-y-4 overflow-y-auto">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-4">
                  <div className="space-y-1">
                    <span className="text-xs text-amber-400 font-mono">
                      Posted by: {activeVideo.postedBy} ({activeVideo.authorRole})
                    </span>
                    <p className="text-xs text-slate-400">
                      Published on {new Date(activeVideo.postedAt).toLocaleDateString("en-US", { dateStyle: "full" })}
                    </p>
                  </div>
                  <div className="flex items-center space-x-3">
                    <button
                      onClick={(e) => handleLike(activeVideo.id, e)}
                      className={`px-3.5 py-1.5 rounded-xl border border-slate-700 flex items-center space-x-1.5 text-xs transition cursor-pointer ${
                        likedPosts[activeVideo.id]
                          ? "bg-rose-500/20 text-rose-300 border-rose-500/40 font-bold"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${likedPosts[activeVideo.id] ? "fill-rose-500 text-rose-500" : ""}`} />
                      <span>{(activeVideo.likesCount ?? 0) + (likedPosts[activeVideo.id] ? 1 : 0)} Likes</span>
                    </button>
                    <button
                      onClick={(e) => handleShare(activeVideo, e)}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 flex items-center space-x-1.5 text-xs transition cursor-pointer"
                    >
                      <Share2 className="w-4 h-4" />
                      <span>Share</span>
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-400 uppercase font-mono">
                    Broadcast Overview
                  </h4>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    {activeVideo.description}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {(activeVideo.tags ?? []).map((t, idx) => (
                    <span key={idx} className="text-[11px] text-amber-400 bg-amber-950/40 border border-amber-800/40 px-2.5 py-0.5 rounded font-mono">
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ADMIN POST VIDEO MODAL */}
      <AnimatePresence>
        {showAdminModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-2xl w-full shadow-2xl overflow-hidden font-sans max-h-[92vh] flex flex-col"
            >
              <div className="p-5 sm:p-6 bg-gradient-to-r from-slate-900 via-primary to-slate-900 text-white flex items-center justify-between border-b border-amber-500/20">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
                    <Video className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center space-x-2">
                      <h3 className="font-display font-bold text-base sm:text-lg">
                        Admin: Post Campus Video Broadcast
                      </h3>
                      <span className="bg-amber-400 text-slate-950 text-[10px] font-black uppercase px-2 py-0.5 rounded-full font-mono">
                        SECURE GATE
                      </span>
                    </div>
                    <p className="text-xs text-amber-300 font-mono">
                      የዩኒቨርሲቲው ይፋዊ ቪዲዮ መለጠፊያና ማሰራጫ
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowAdminModal(false)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-200 transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {!isMediaAdminAuth ? (
                <div className="p-6 sm:p-8 space-y-6">
                  <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-2xl flex items-start space-x-3">
                    <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs text-amber-900 dark:text-amber-200">
                      <p className="font-bold">
                        Video Upload Authorization Required
                      </p>
                      <p className="leading-relaxed text-slate-700 dark:text-slate-300">
                        በዩኒቨርሲቲው ይፋዊ ስክሪን ላይ ቪዲዮ ለመለጠፍ የአድሚን የይለፍ ቃል ማስገባት ያስፈልጋል።
                      </p>
                    </div>
                  </div>

                  {adminError && (
                    <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs font-semibold text-red-700 dark:text-red-300 flex items-center space-x-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{adminError}</span>
                    </div>
                  )}

                  <form onSubmit={handleAdminVerify} className="space-y-4">
                    <div className="space-y-1.5 text-xs">
                      <label className="block text-slate-800 dark:text-slate-200 font-semibold">
                        Admin Username • የተጠቃሚ ስም
                      </label>
                      <div className="relative">
                        <UserCheck className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                        <input
                          type="text"
                          required
                          placeholder="Enter your admin username"
                          className="w-full border border-slate-200 dark:border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 bg-slate-50/50 dark:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-800 focus:border-primary focus:outline-none"
                          value={adminUsername}
                          onChange={(e) => setAdminUsername(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <label className="text-slate-800 dark:text-slate-200 font-semibold">
                          Admin Password • የይለፍ ቃል
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowForgotModal(true)}
                          className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline font-semibold flex items-center space-x-1 cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          <span>Forgot Password? • የይለፍ ቃል ረሱ?</span>
                        </button>
                      </div>
                      <div className="relative">
                        <Lock className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
                        <input
                          type="password"
                          required
                          placeholder="Enter your account password"
                          className="w-full border border-slate-200 dark:border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 bg-slate-50/50 dark:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-800 focus:border-primary focus:outline-none"
                          value={adminPassword}
                          onChange={(e) => setAdminPassword(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="pt-3 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setShowAdminModal(false)}
                        className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold transition"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={adminVerifying}
                        className="flex-1 university-gradient hover:opacity-95 text-white py-2.5 rounded-xl font-bold text-xs sm:text-sm shadow-md transition flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <KeyRound className="w-4 h-4 text-amber-300" />
                        <span>{adminVerifying ? "Verifying..." : "Unlock & Proceed to Video Upload"}</span>
                      </button>
                    </div>
                  </form>
                </div>
              ) : (
                <form onSubmit={handleCreatePost} className="p-6 sm:p-8 space-y-4 overflow-y-auto flex-1 text-slate-800 dark:text-slate-200">
                  <div className="flex items-center justify-between p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl text-xs">
                    <span className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center space-x-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span>Verified: {verifiedAdminName || "Media Administrator"}</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleAdminLock}
                      className="text-[11px] font-bold text-slate-500 hover:text-red-500 transition cursor-pointer flex items-center space-x-1"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>Lock</span>
                    </button>
                  </div>

                  {formSuccess ? (
                    <div className="p-8 text-center space-y-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 rounded-2xl">
                      <div className="w-12 h-12 rounded-full bg-emerald-500 text-white flex items-center justify-center mx-auto shadow-md">
                        <Check className="w-6 h-6" />
                      </div>
                      <h4 className="font-bold text-emerald-800 dark:text-emerald-300 text-base">
                        Broadcast Successfully Published!
                      </h4>
                      <p className="text-xs text-emerald-600 dark:text-emerald-400">
                        The video has been published to the home media screen and is now accessible to students, faculty, and public visitors.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                          Broadcast Title / የቪዲዮው ርዕስ *
                        </label>
                        <input
                          type="text"
                          required
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          placeholder="e.g., Mekdela Amba University 2026 Academic Research Symposium"
                          className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-amber-400 text-slate-900 dark:text-white"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                            Category / ዘርፍ *
                          </label>
                          <select
                            value={category}
                            onChange={(e) => setCategory(e.target.value as any)}
                            className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-amber-400 text-slate-900 dark:text-white"
                          >
                            <option value="GRADUATION_CEREMONY">Graduation Ceremony (የምረቃ ስነ-ስርዓት)</option>
                            <option value="PRESIDENTIAL_ADDRESS">Presidential Address (የፕሬዝዳንት ንግግር)</option>
                            <option value="TECH_EXPO">Tech Expo & AI Innovations (የቴክኖሎጂ አውደ-ርዕይ)</option>
                            <option value="RESEARCH_INNOVATION">Research & Agriculture (ምርምርና ፈጠራ)</option>
                            <option value="STUDENT_LIFE">Student Campus Life (የተማሪዎች ቆይታ)</option>
                            <option value="CAMPUS_NEWS">General Campus News (አጠቃላይ ዜና)</option>
                          </select>
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                            Video Duration (e.g., 14:20)
                          </label>
                          <input
                            type="text"
                            value={duration}
                            onChange={(e) => setDuration(e.target.value)}
                            placeholder="12:45"
                            className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-amber-400 text-slate-900 dark:text-white"
                          />
                        </div>
                      </div>

                      <div className="space-y-3">
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                          Video Source • የቪዲዮ ምንጭ <span className="text-red-500">*</span>
                        </label>

                        <div className="relative">
                          <ExternalLink className="absolute left-3.5 top-2.5 w-4 h-4 text-slate-400" />
                          <input
                            type="url"
                            value={videoUrl}
                            onChange={(e) => setVideoUrl(e.target.value)}
                            placeholder="https://www.youtube.com/watch?v=... or paste video URL"
                            disabled={!!selectedFile}
                            className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-amber-400 text-slate-900 dark:text-white disabled:opacity-50 disabled:cursor-not-allowed"
                          />
                        </div>

                        <div className="border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-xl p-4 bg-slate-50/50 dark:bg-slate-800/40 transition hover:border-amber-400">
                          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                            <div className="flex items-center space-x-3 w-full sm:w-auto">
                              <FileVideo className="w-6 h-6 text-amber-500 shrink-0" />
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                                  {selectedFileName || "Choose a video file from your computer"}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  MP4, WebM, OGG • Max 200MB
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center space-x-2 shrink-0">
                              <input
                                type="file"
                                id="videoFileInput"
                                accept="video/*"
                                onChange={handleFileSelect}
                                className="hidden"
                              />
                              <label
                                htmlFor="videoFileInput"
                                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-lg text-xs cursor-pointer transition shadow-sm flex items-center space-x-1.5"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                <span>Browse Files</span>
                              </label>
                              {selectedFileName && (
                                <button
                                  type="button"
                                  onClick={handleClearFile}
                                  className="px-3 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-300 text-slate-700 dark:text-slate-300 font-semibold rounded-lg text-xs transition"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-[10px] text-slate-500 mt-2 text-center sm:text-left">
                            Select a file to automatically set the video source. You can also paste a URL above.
                          </p>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                          Custom Thumbnail Image URL (Optional)
                        </label>
                        <input
                          type="url"
                          value={thumbnailUrl}
                          onChange={(e) => setThumbnailUrl(e.target.value)}
                          placeholder="https://images.unsplash.com/photo-...?auto=format&fit=crop&w=800"
                          className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-amber-400 text-slate-900 dark:text-white"
                        />
                        <p className="text-[11px] text-slate-500">
                          Leave blank to use the institutional HD photography preset for this category.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                          Broadcast Description / ማብራሪያ
                        </label>
                        <textarea
                          rows={3}
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Provide details about the campus event, speakers, key research findings, or ceremony agenda..."
                          className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-amber-400 text-slate-900 dark:text-white resize-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                            Tags (comma separated)
                          </label>
                          <input
                            type="text"
                            value={tagsInput}
                            onChange={(e) => setTagsInput(e.target.value)}
                            placeholder="MAU, Graduation2026, Tech"
                            className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-amber-400 text-slate-900 dark:text-white"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                            Posting Authority
                          </label>
                          <input
                            type="text"
                            value={posterName}
                            onChange={(e) => setPosterName(e.target.value)}
                            placeholder="Name of posting administrator"
                            className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-amber-400 text-slate-900 dark:text-white"
                          />
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center space-x-3">
                        <input
                          type="checkbox"
                          id="featuredVideo"
                          checked={isFeatured}
                          onChange={(e) => setIsFeatured(e.target.checked)}
                          className="w-4 h-4 text-primary rounded focus:ring-primary accent-amber-500 cursor-pointer"
                        />
                        <label htmlFor="featuredVideo" className="text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer">
                          Set as Featured Broadcast on Main Screen (የዋናው ስክሪን ተመራጭ ቪዲዮ)
                        </label>
                      </div>

                      <div className="pt-3 flex items-center justify-end space-x-3">
                        <button
                          type="button"
                          onClick={() => setShowAdminModal(false)}
                          className="px-5 py-2.5 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold transition cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="px-6 py-2.5 bg-gradient-to-r from-primary to-primary-dark hover:from-primary-dark hover:to-primary text-white rounded-xl text-xs font-bold transition shadow-md cursor-pointer flex items-center space-x-2"
                        >
                          <Video className="w-4 h-4" />
                          <span>Publish Video Broadcast</span>
                        </button>
                      </div>
                    </>
                  )}
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <ForgotPasswordModal
        isOpen={showForgotModal}
        onClose={() => setShowForgotModal(false)}
        onAutoFillLogin={(email) => {
          setAdminUsername(email);
        }}
      />
    </section>
  );
};
export default CampusMediaBroadcast;
