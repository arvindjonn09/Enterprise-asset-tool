'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from './first-login-welcome.module.css';

export function FirstLoginWelcome({ destination }: { destination: '/assets' | '/financials' }) {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const [playbackMessage, setPlaybackMessage] = useState('');
  const [showPlayButton, setShowPlayButton] = useState(false);
  const [playbackStarted, setPlaybackStarted] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    video.current?.play().then(() => setPlaybackStarted(true)).catch(() => {
      setShowPlayButton(true);
      setPlaybackMessage('Autoplay could not start. Select Play or skip to your workspace.');
    });
  }, []);

  function playVideo() {
    video.current?.play().then(() => {
      setShowPlayButton(false);
      setPlaybackStarted(true);
      setPlaybackMessage('');
    }).catch(() => {
      setShowPlayButton(true);
      setPlaybackMessage('The video could not be played. You can skip to your workspace.');
    });
  }

  function openWorkspace() {
    router.replace(destination);
  }

  return (
    <main className={styles.screen}>
      <section className={styles.content} aria-labelledby="first-login-title">
        <h1 id="first-login-title">Welcome to Asset Management</h1>
        <p className={styles.visuallyHidden}>Your workspace is ready. Play or skip the welcome video.</p>
        <video
          ref={video}
          className={styles.video}
          muted
          playsInline
          preload="none"
          aria-label="Welcome video"
          onEnded={openWorkspace}
          onError={() => {
            setShowPlayButton(true);
            setPlaybackMessage('The video could not be loaded. You can skip to your workspace.');
          }}
        >
          <source src="/api/settings/welcome-video" type="video/mp4" />
        </video>
        <button className={`${styles.play} ${showPlayButton ? styles.playVisible : ''} ${playbackStarted ? styles.playHidden : ''}`} type="button" onClick={playVideo}>Play welcome video</button>
        {playbackMessage && <p className={styles.status} role="status">{playbackMessage}</p>}
        <button className={styles.skip} type="button" onClick={openWorkspace}>Skip to workspace</button>
      </section>
    </main>
  );
}
