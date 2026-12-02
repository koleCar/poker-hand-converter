import type { Metadata } from "next";
import { BoardsButton } from "../../components/forum/BoardsSheet";
import { ForumLayout } from "../../components/forum/ForumLayout";
import { ServerFrame } from "../../components/shell/ServerFrame";
import { getDict } from "../../lib/i18n/server";
import { readBoardCounts, readBoards } from "../../lib/server/forum";
import { SavedList } from "./SavedScreen";
import styles from "../../components/forum/forum.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return { title: en.social.savedTitle, robots: { index: false, follow: false } };
}

/**
 * `/saved` — the bookmarks, inside the forum's frame like every other entry in
 * its sidebar (Forum tab lit, "Saved" current). The frame is server HTML; the
 * list itself is private, so it is a client island reading the select-own policy.
 */
export default async function SavedPage() {
  const en = await getDict();
  const [boards, counts] = await Promise.all([readBoards(), readBoardCounts()]);

  return (
    <ServerFrame tab="forum">
      <ForumLayout t={en} boards={boards} counts={counts} current={null} nav="saved">
        <div className={styles.feedPage}>
          <h1 className={styles.visuallyHidden}>{en.social.savedHeading}</h1>
          <header className={styles.boardHead}>
            <span className={styles.boardName}>{en.social.savedHeading}</span>
          </header>
          <div>
            <BoardsButton label={en.forum.nav.saved} menuLabel={en.forum.nav.menu} />
          </div>
          <SavedList />
        </div>
      </ForumLayout>
    </ServerFrame>
  );
}
