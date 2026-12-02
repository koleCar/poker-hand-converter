"use client";

import { useEffect, useState } from "react";
import { RailLoader } from "@rail/ui/loader/RailLoader";
import { MyVotesProvider } from "../../components/forum/MyVotes";
import { PostCard } from "../../components/forum/PostCard";
import { useAuth } from "../../lib/auth";
import { mySavedPosts } from "../../lib/db/social";
import type { ForumPost } from "../../lib/forum/types";
import { useDict } from "../../lib/i18n/client";
import styles from "../../components/forum/forum.module.css";

/** Client half of `/saved`: private bookmarks, read through a select-own policy. */
export function SavedList() {
  const en = useDict();
  const auth = useAuth();
  const [posts, setPosts] = useState<ForumPost[] | null>(null);

  useEffect(() => {
    if (!auth.isSignedIn) return;
    let active = true;
    mySavedPosts().then(
      (rows) => {
        if (active) setPosts(rows);
      },
      () => {
        if (active) setPosts([]);
      },
    );
    return () => {
      active = false;
    };
  }, [auth.isSignedIn]);

  if (!auth.isSignedIn) {
    return (
      <div className={styles.emptyPanel}>
        <button type="button" className="btn btn--primary" onClick={() => auth.requestSignIn()}>
          {en.settings.signInCta}
        </button>
      </div>
    );
  }

  if (posts === null) return <RailLoader centered label={en.loading.route.saved} />;

  if (posts.length === 0) {
    return (
      <div className={styles.emptyPanel}>
        <p>{en.social.noSaved}</p>
      </div>
    );
  }

  return (
    <MyVotesProvider postIds={posts.map((post) => post.publicId)}>
      <div className={`${styles.feed} rail-stagger`}>
        {posts.map((post, index) => (
          <PostCard t={en} key={post.publicId} post={post} index={index} />
        ))}
      </div>
    </MyVotesProvider>
  );
}
