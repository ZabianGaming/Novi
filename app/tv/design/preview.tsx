"use client";
/* eslint-disable jsx-a11y/no-static-element-interactions -- Preview containers handle bubbled remote keys from native controls without adding focus targets. */
import { useRef, useState } from "react";
import { TvButton, TvDialog, TvInput, TvStatus } from "../controls";
import { TvIcon } from "../icons";
import { TvPlayerControls } from "../player-controls";
import styles from "./preview.module.css";

const titles = [
  { name: "The Last Horizon", category: "Science fiction · 2026 · 1h 48m", description: "An expedition beyond the familiar brings a crew home to a world they no longer recognize.", color: "#47677d", symbol: "◯" },
  { name: "Northbound", category: "Drama · 2025 · 8 episodes", description: "Two strangers cross a quiet wilderness, each carrying a reason to keep going.", color: "#48675c", symbol: "△" },
  { name: "After the Rain", category: "Drama · 2026 · 1h 36m", description: "A small town finds an unexpected connection after a season of change.", color: "#6e5367", symbol: "◒" },
  { name: "Open Water", category: "Adventure · 2025 · 6 episodes", description: "One voyage, a changing coastline, and stories waiting beyond the harbor.", color: "#365e86", symbol: "≈" },
  { name: "City of Echoes", category: "Mystery · 2026 · 10 episodes", description: "A forgotten recording draws an archivist into the hidden history of her city.", color: "#6c5f42", symbol: "◇" },
  { name: "The Long Way Home Across the Northern Mountains", category: "Adventure · 2026", description: "A long title and missing artwork example for checking layout and readability.", color: "#3f4659", symbol: "" },
];
type Screen = "Home" | "Title" | "Player" | "States";
export function TvDesignPreview() {
  const [screen, setScreen] = useState<Screen>("Home"), [selected, setSelected] = useState(0), [dialog, setDialog] = useState("");
  const [paused, setPaused] = useState(true), [position, setPosition] = useState(1920), [saved, setSaved] = useState(false);
  const [captions,setCaptions] = useState(false), [sampleQuality,setSampleQuality] = useState("Original");
  const [query, setQuery] = useState(""), [message, setMessage] = useState("");
  const opener = useRef<HTMLElement | null>(null), content = useRef<HTMLDivElement>(null);
  const title = titles[selected];
  function changeScreen(next: Screen) {
    setScreen(next);
    // React commits the new panel before focus enters it; never scroll an old target.
    requestAnimationFrame(() => (content.current?.querySelector<HTMLElement>('[data-tv-default]') || content.current?.querySelector<HTMLElement>('button:not(:disabled),input,a[href]'))?.focus());
  }
  function openTitle(index: number, element: HTMLElement) { opener.current = element; setSelected(index); changeScreen("Title"); }
  function returnHome() {
    setScreen("Home");
    requestAnimationFrame(() => {
      const card = content.current?.querySelector<HTMLElement>(`[data-tv-key="sample:${selected}"]`);
      (card || opener.current)?.focus();
      card?.scrollIntoView({block:"nearest",inline:"nearest"});
    });
  }
  const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return <div className={styles.preview} data-tv-design="" onKeyDown={event => {
    if (dialog) return;
    if (event.key === "Escape" && screen !== "Home") { event.preventDefault(); returnHome(); }
  }}>
    <div className={styles.intro}><h1>TV design preview</h1><p>Sample content · Controls and layout only; nothing here changes your library or starts a stream.</p></div>
    <div className={styles.tabs} role="group" aria-label="Preview screens" data-tv-region="preview-tabs">{(["Home", "Title", "Player", "States"] as Screen[]).map(name => <TvButton key={name} data-tv-key={name} aria-pressed={screen === name} onClick={() => changeScreen(name)}>{name}</TvButton>)}</div>
    <div ref={content}>
      {screen === "Home" ? <>
        <section className={styles.hero} aria-label="Featured title">
          <div className={styles.art} aria-hidden="true" style={{backgroundColor:title.color}}><span>{title.symbol || "N"}</span></div>
          <div className={styles.heroCopy}><p className={styles.eyebrow}>Continue watching</p><h2>{title.name}</h2><p className={styles.meta}>{title.category}</p><p className={styles.description}>{title.description}</p><div data-tv-region="hero-actions"><TvButton primary icon="play" data-tv-key="resume" onClick={() => changeScreen("Player")}>Resume · {clock(position)}</TvButton><TvButton icon="info" data-tv-key="details" onClick={() => changeScreen("Title")}>More info</TvButton></div></div>
        </section>
        <section className={styles.shelf}><h2>Explore</h2><div className={styles.rail} data-tv-region="sample-titles">{titles.map((item,index) => <button type="button" key={item.name} aria-label={`${item.name}. ${item.category}`} className={styles.card} data-tv-key={`sample:${index}`} onFocus={() => setSelected(index)} onClick={event => openTitle(index,event.currentTarget)}>
          <span className={styles.artwork} style={{backgroundColor:item.color}}><span className={styles.symbol} aria-hidden="true">{item.symbol || "N"}</span><span className={styles.artTitle}>{item.name}</span></span><span className={styles.cardName}>{item.name}</span><span className={styles.cardMeta}>{item.category}</span>
        </button>)}</div></section>
      </> : null}
      {screen === "Title" ? <>
        <section className={`${styles.hero} ${styles.titleHero}`}><div className={styles.art} aria-hidden="true" style={{backgroundColor:title.color}}><span>{title.symbol || "N"}</span></div><div className={styles.heroCopy}><p className={styles.eyebrow}>Movie details</p><h2>{title.name}</h2><p className={styles.meta}>{title.category}</p><p className={styles.description}>{title.description}</p><div data-tv-region="title-actions"><TvButton primary icon="play" data-tv-key="resume" onClick={() => changeScreen("Player")}>Resume</TvButton><TvButton icon="back" data-tv-key="restart" onClick={() => {setPosition(0);changeScreen("Player");}}>Start over</TvButton><TvButton icon="list" data-tv-key="save" aria-pressed={saved} onClick={() => setSaved(!saved)}>{saved ? "Saved to Watchlist" : "Add to Watchlist"}</TvButton></div></div></section>
        <div data-tv-region="title-secondary"><TvButton icon="close" data-tv-key="return" onClick={returnHome}>Back to browsing</TvButton><TvButton icon="info" data-tv-key="about" onClick={() => setDialog("About this title")}>About this title</TvButton></div>
      </> : null}
      {screen === "Player" ? <section className={styles.fullscreenPlayer} aria-label="Player control preview"><div className={styles.playerScene} style={{backgroundColor:title.color}}><span aria-hidden="true">{title.symbol || "N"}</span></div><TvPlayerControls title={title.name} subtitle="Sample content · Layout and controls only" playing={!paused} pending={false} waiting={false} ended={position >= 6480} position={position} duration={6480} notice={null} toggle={() => { if(position >= 6480)setPosition(0);setPaused(value => !value); }} play={() => setPaused(false)} pause={() => setPaused(true)} seek={setPosition} close={() => changeScreen("Title")} menus={[
        {id:"audio",label:"Audio",description:"Sample audio choice; no real stream is playing.",options:[{id:"english",label:"English",selected:true,select:()=>{}}]},
        {id:"subtitles",label:"Captions",description:"Sample caption choices.",options:[{id:"off",label:"Off",selected:!captions,select:()=>setCaptions(false)},{id:"english",label:"English",selected:captions,select:()=>setCaptions(true)}]},
        {id:"quality",label:"Quality",description:"Sample quality choices; real choices depend on the stream.",options:["Auto","Original","1080p"].map(label=>({id:label,label,selected:sampleQuality===label,select:()=>setSampleQuality(label)}))},
      ]}/></section> : null}
      {screen === "States" ? <section className={styles.states}><h2>Controls and recovery</h2><div data-tv-region="state-actions"><TvButton primary icon="play" data-tv-key="ready" onClick={() => setMessage("The sample action completed.")}>Play</TvButton><TvButton busy icon="play">Preparing…</TvButton><TvButton disabled icon="captions">Captions unavailable</TvButton><TvButton icon="settings" data-tv-key="dialog" onClick={() => setDialog("Control settings")}>Open dialog</TvButton></div><TvInput label="Search input example" value={query} onChange={event => setQuery(event.target.value)} data-tv-arrow-exit="" placeholder="Movie or show title" /><TvStatus>No saved titles yet. Add a movie or show to your Watchlist.</TvStatus><TvStatus error>Could not load this section. Check your connection and try again.</TvStatus><div data-tv-region="recovery-actions"><TvButton data-tv-key="retry" onClick={() => setMessage("Retry selected. This preview makes no server request.")}>Try again</TvButton></div>{message ? <TvStatus>{message}</TvStatus> : null}</section> : null}
    </div>
    {dialog ? <TvDialog title={dialog} onClose={() => setDialog("")}><p>{dialog === "Captions" || dialog === "Audio" ? "This is a menu layout preview. Available tracks will come from the playing source in the player implementation phase." : "Use arrows to move, OK to select, and Back to close. Focus returns to the control that opened this dialog."}</p><div><TvButton icon="info" onClick={() => setMessage("Sample option selected.")}>Sample option</TvButton></div></TvDialog> : null}
    <div className={styles.note}><TvIcon name="info" /><p>Check the focused control’s outline, contrast and icon size. The highlighted navigation page remains distinct from remote focus.</p></div>
  </div>;
}
