<script>
    import SeasonHeroScene from '$lib/components/SeasonHeroScene.svelte'
    import SeasonBats from '$lib/components/SeasonBats.svelte'
    import { get } from 'svelte/store'
    import { browser } from '$app/environment'
    import { onMount, onDestroy } from 'svelte'
    import { fade } from 'svelte/transition'
    import Icon from '@iconify/svelte'
    import { createImageSet } from '$lib/image'
    import { getLocalizedName } from '$lib/i18n'
    import { preferences, isReducedMotion } from '$lib/stores/preferences'
    import { extractTheme } from '$lib/utils/theme' // Your new theme engine
    import CartridgeItem from '../../routes/CartridgeItem.svelte'

    let { recentUpdates = [], preferredRegion = 'US' } = $props()

    /** @type {HTMLElement | undefined} */
    let container = $state()
    /** The whole carousel: what each slide's cartridge is clipped to */
    /** @type {HTMLElement | undefined} */
    let carousel = $state()
    /**
     * What the cartridges are clipped to: the carousel, and a little below it, so a
     * cartridge can stand on the lower edge and reach out of the panel
     * @type {HTMLElement | undefined}
     */
    let clipZone = $state()
    /** Which slides' cartridges are being drawn in 3D (the overhang only suits those) */
    let slideGl = $state(/** @type {boolean[]} */ ([]))
    let anyGl = $derived(slideGl.some(Boolean))
    let heroIndex = $state(0)
    let isPaused = $state(false)
    /** Slides whose banner did not load: no img at all, so no broken-picture icon */
    let bannerFailed = $state(/** @type {Record<number, boolean>} */ ({}))

    /**
     * Stopped by the reader, as opposed to paused while a pointer rests on it
     *
     * Hover was the only way to stop this, which is no way at all on a phone or
     * from a keyboard - and it advances every 6 seconds through fourteen slides
     * while someone is trying to read one. WCAG 2.2.2 asks for a way to stop
     * anything that moves on its own for longer than five seconds
     */
    let isStopped = $state(false)

    // Someone who has asked their system for less motion has already answered
    // the question, so it never starts
    let prefersReducedMotion = $state(false)
    let dynamicTheme = $state(null)
    
    /** @type {ReturnType<typeof setInterval>} */
    let carouselTimer

    // Auto-extract theme when the active slide changes
    $effect(() => {
        if (!browser || recentUpdates.length === 0) return
        const activeGame = recentUpdates[heroIndex]
        if (activeGame?.bannerUrl) {
            extractTheme(activeGame.bannerUrl).then(theme => {
                dynamicTheme = theme
            })
        }
    })

    function startCarousel () {
        if (!browser) return
        clearInterval(carouselTimer)
        carouselTimer = setInterval(() => {
            if (!isPaused && !isStopped && !prefersReducedMotion && recentUpdates.length > 0) {
                nextHero()
            }
        }, 6000) // 6 seconds per slide
    }

    function nextHero () {
        if (!container) return
        let nextIndex = (heroIndex + 1) % recentUpdates.length
        scrollTo(nextIndex)
    }

    function prevHero () {
        if (!container) return
        let prevIndex = (heroIndex - 1 + recentUpdates.length) % recentUpdates.length
        scrollTo(prevIndex)
    }

    /** @param {number} index */
    function setHero (index) {
        scrollTo(index)
        startCarousel()
    }

    /** @param {number} index */
    function scrollTo (index) {
        if (!container) return
        heroIndex = index
        const slide = container.children[index]
        if (slide) {
            container.scrollTo({
                // @ts-ignore
                left: slide.offsetLeft,
                behavior: 'smooth',
            })
        }
    }

    function handleScroll () {
        if (!container) return
        const scrollLeft = container.scrollLeft
        const width = container.clientWidth
        const newIndex = Math.round(scrollLeft / width)
        if (newIndex !== heroIndex && newIndex >= 0 && newIndex < recentUpdates.length) {
            heroIndex = newIndex
        }
    }

    onMount(() => {
        // Followed live, not read once: someone can turn it on while the page
        // is open, and the slideshow should stop when they do. It is the device's
        // setting unless the visitor chose otherwise in Settings
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
        const update = () => (prefersReducedMotion = isReducedMotion(get(preferences)))
        update()
        motion.addEventListener('change', update)
        const unsubscribe = preferences.subscribe(update)

        if (recentUpdates.length > 0) startCarousel()

        return () => {
            motion.removeEventListener('change', update)
            unsubscribe()
        }
    })

    onDestroy(() => {
        if (browser) clearInterval(carouselTimer)
    })
</script>

{#if recentUpdates.length > 0}
    <!-- Wrapped so the bats can fly over the whole panel, which clips its own contents -->
    <div class="hero-wrap">
    <section
        bind:this={carousel}
        class="hero-carousel"
        class:overhang={anyGl}
        style:--dynamic-primary={dynamicTheme?.primary || 'var(--primary-color)'}
        style:--dynamic-accent={dynamicTheme?.accent || 'rgba(255,255,255,0.1)'}
        style:--dynamic-overlay={dynamicTheme?.overlay || 'rgba(0,0,0,0.8)'}
        onmouseenter={() => (isPaused = true)}
        onmouseleave={() => (isPaused = false)}
        onfocusin={() => (isPaused = true)}
        onfocusout={() => (isPaused = false)}
        aria-label="Featured recently updated games"
        in:fade
    >
        <span class="clip-zone" bind:this={clipZone} aria-hidden="true"></span>
        <!-- The progress bars are the top border of the hero: one segment per slide,
             the current one filling as it plays -->
        <div class="indicators">
            {#each recentUpdates as _, i}
                <button
                    class="indicator-bar"
                    class:active={i === heroIndex}
                    class:done={i < heroIndex}
                    class:paused={isPaused || isStopped || prefersReducedMotion}
                    onclick={() => setHero(i)}
                    aria-label="Go to slide {i + 1}"
                    aria-current={i === heroIndex}
                >
                    <span class="bar-track"><span class="progress-fill"></span></span>
                </button>
            {/each}
        </div>

        <div class="carousel-track" bind:this={container} onscroll={handleScroll}>
            {#each recentUpdates as game, i}
                {@const bannerSet = createImageSet(game.bannerUrl, {
                    highRes: $preferences.highResImages,
                    bannerWidth: 1000,
                })}
                {@const name = getLocalizedName(game.names, preferredRegion)}
                {@const perf = game.performance || { docked: {}, handheld: {} }}
                {@const isActive = i === heroIndex}

                <div class="carousel-slide" class:is-active={isActive}>
                    <div class="hero-bg">
                        {#if bannerSet && !bannerFailed[i]}
                            <img
                                onerror={() => (bannerFailed[i] = true)}
                                class:lqip={!!game.bannerLqip}
                                style:--lqip={game.bannerLqip
                                    ? `url("${game.bannerLqip}")`
                                    : null}
                                src={bannerSet.src}
                                srcset={bannerSet.srcset}
                                alt=""
                                loading={i === 0 ? 'eager' : 'lazy'}
                                fetchpriority={i === 0 ? 'high' : 'auto'}
                            />
                        {/if}
                        <div class="hero-overlay"></div>
                    </div>

                    <!-- The season's scene, in layers over the banner and under the text and
                         the cartridge. One at a time: the slide that is showing -->
                    {#if isActive}<SeasonHeroScene />{/if}

                    <div class="hero-content">
                        <div class="hero-eyebrow">
                            <span class="hero-badge">
                                <Icon icon="mdi:clock-outline" /> Latest Update
                            </span>
                            {#if game.publisher}
                                <a class="hero-publisher" href="/publisher/{encodeURIComponent(game.publisher)}" tabindex={isActive ? 0 : -1}>{game.publisher}</a>
                            {/if}
                        </div>

                        <h2>{name}</h2>

                        {#if perf.docked?.target_fps || perf.handheld?.target_fps}
                            <div class="hero-performance">
                                <!-- Named, not left to the icon. These two read
                                     identically - "30 FPS" beside "30 FPS" - and
                                     which is which was carried entirely by a 16px
                                     television against a 16px console -->
                                {#if perf.docked?.target_fps}
                                    <span class="perf-glass-badge" title="Docked mode">
                                        <Icon icon="mdi:television" width="16" />
                                        <span class="perf-mode">Docked</span>
                                        {perf.docked.target_fps === 'Unlocked' ? '60' : perf.docked.target_fps} FPS
                                    </span>
                                {/if}
                                {#if perf.handheld?.target_fps}
                                    <span class="perf-glass-badge" title="Handheld mode">
                                        <Icon icon="mdi:nintendo-switch" width="16" />
                                        <span class="perf-mode">Handheld</span>
                                        {perf.handheld.target_fps === 'Unlocked' ? '60' : perf.handheld.target_fps} FPS
                                    </span>
                                {/if}
                                {#if perf.docked?.resolution_type || perf.handheld?.resolution_type}
                                    <span class="perf-glass-badge">
                                        <Icon icon="mdi:monitor-screenshot" width="16" />
                                        {perf.docked?.resolution_type || perf.handheld?.resolution_type}
                                    </span>
                                {/if}
                            </div>
                        {/if}

                        <div class="hero-actions">
                            <a href="/title/{game.id}" class="hero-cta primary-cta">
                                View Details <Icon icon="mdi:arrow-right" />
                            </a>
                        </div>
                    </div>

                    <!-- The game's cartridge, on the right. Only the slide that is showing
                         has one drawn, and it never leaves the carousel while the slides
                         move. It is a link like the cards below, so opening it slides it in -->
                    <div class="hero-cart" aria-hidden={!isActive}>
                        <CartridgeItem
                            titleData={game}
                            pose="hero"
                            layout="snap"
                            shown={isActive}
                            clipTo={clipZone}
                            onglactive={(on) => { slideGl[i] = on }}
                        />
                    </div>
                </div>
            {/each}
        </div>

        <div class="hero-controls">
            <span class="slide-count" aria-hidden="true">
                {heroIndex + 1} / {recentUpdates.length}
            </span>

            <div class="nav-buttons">
                <button
                    class="control-btn"
                    onclick={() => (isStopped = !isStopped)}
                    aria-label={isStopped ? 'Resume automatic slideshow' : 'Pause automatic slideshow'}
                    aria-pressed={isStopped}
                >
                    <Icon icon={isStopped ? 'mdi:play' : 'mdi:pause'} width="20" />
                </button>
                <button class="control-btn" onclick={prevHero} aria-label="Previous">
                    <Icon icon="mdi:chevron-left" width="24" />
                </button>
                <button class="control-btn" onclick={nextHero} aria-label="Next">
                    <Icon icon="mdi:chevron-right" width="24" />
                </button>
            </div>
        </div>
    </section>
    <SeasonBats />
    </div>
{/if}

<style>
    .hero-wrap {
        position: relative;
    }

    .hero-carousel {
        position: relative;
        display: flex;           /* Add this */
        flex-direction: column;  /* Add this */
        border-radius: 20px;
        overflow: hidden;
        color: white;
        /* Grows with a long title instead of cutting it off at the top */
        min-height: 440px;
        margin-bottom: 0;
        box-shadow: 0 20px 40px -10px rgba(0, 0, 0, 0.3);
        background-color: var(--surface-color);
        transition: --dynamic-primary 0.5s ease, --dynamic-overlay 0.5s ease;
    }

    /* Invisible: only its box matters, as the area a cartridge may be drawn in */
    .clip-zone {
        position: absolute;
        left: 0;
        right: 0;
        top: 0;
        bottom: 0;
        pointer-events: none;
        visibility: hidden;
    }

    .carousel-track {
        display: flex;
        flex: 1; /* Changed from height: 100% to fix mobile collapsing */
        overflow-x: auto;
        /* Only sideways: with overflow-x set, the other axis would otherwise scroll too,
           and the cartridge standing below the panel makes the content taller than it */
        overflow-y: hidden;
        overscroll-behavior-y: auto;
        scroll-snap-type: x mandatory;
        scrollbar-width: none;
        scroll-behavior: smooth;
    }
    .carousel-track::-webkit-scrollbar { display: none; }

    .carousel-slide {
        position: relative;
        flex: 0 0 100%;
        scroll-snap-align: center;
        display: flex;
        flex-direction: column;
        justify-content: flex-end;
        padding: 2.75rem 3rem 5rem;
    }

    .hero-bg {
        position: absolute;
        inset: 0;
        z-index: 0;
        overflow: hidden; /* Contains the zoom animation */
        background-color: var(--dynamic-primary); /* Fallback before load */
    }

    .hero-bg img {
        position: absolute; /* Add this to pin it perfectly */
        inset: 0;           /* Add this */
        display: block;     /* Kills the magic white space at the bottom */
        width: 100%;
        height: 100%;
        object-fit: cover;
        transform: scale(1.05);
        transition: transform 6s cubic-bezier(0.25, 0.46, 0.45, 0.94);
    }

    /* Cinematic pan/zoom effect only for the active slide */
    .carousel-slide.is-active .hero-bg img {
        transform: scale(1);
    }

    .hero-overlay {
        position: absolute;
        inset: 0;
        /* Rich, themed gradient: Blends 20% game color with 80% deep black */
        background:
            radial-gradient(
                46% 85% at 79% 78%,
                color-mix(in srgb, var(--dynamic-primary) 46%, transparent),
                transparent 72%
            ),
            linear-gradient(to right, rgba(5, 5, 5, 0.78) 0%, rgba(5, 5, 5, 0.38) 50%, transparent 82%),
            linear-gradient(
                to top,
                color-mix(in srgb, var(--dynamic-primary) 20%, #050505 80%) 0%,
                color-mix(in srgb, var(--dynamic-primary) 10%, rgba(5, 5, 5, 0.8) 90%) 50%,
                transparent 100%
            );
    }

    /* The cartridge: on the right, standing on the lower edge of the panel. Where it
       is drawn in 3D it reaches out of the panel; otherwise (a drawn card) it stays
       inside, where nothing is cut off */
    .hero-cart {
        position: absolute;
        z-index: 1;
        right: clamp(3rem, 9%, 7.5rem);
        bottom: 1.75rem;
        /* A real cartridge: 21 mm wide (31 tall, 3 thick), at this screen's own
           millimetre (a guess, or what the visitor calibrated in Settings) */
        width: calc(21 * var(--real-mm, 3.7795px));
        --cart-max: 100%;
        opacity: 0;
        transition: opacity 0.5s ease 0.15s;
    }

    @media (min-width: 769px) {
        /* The progress bars stay at the bottom left under the text; the buttons go to
           the top right, so the bottom right is the cartridge's */
        .hero-controls {
            inset: 0;
            pointer-events: none;
        }

        .hero-controls > * {
            pointer-events: auto;
        }

        .nav-buttons {
            position: absolute;
            top: 1.25rem;
            right: 1.25rem;
        }
    }

    .carousel-slide.is-active .hero-cart {
        opacity: 1;
    }

    .hero-content {
        position: relative;
        z-index: 1;
        width: 100%;
        /* The cartridge is small now, so the title gets the room it left */
        max-width: min(46rem, calc(100% - 9rem));
        display: flex;
        flex-direction: column;
        gap: 1rem;
        transform: translateY(20px);
        opacity: 0;
        transition: all 0.6s cubic-bezier(0.16, 1, 0.3, 1);
        transition-delay: 0.2s;
    }

    .carousel-slide.is-active .hero-content {
        transform: translateY(0);
        opacity: 1;
    }

    .hero-eyebrow {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.5rem 0.9rem;
    }

    .hero-publisher {
        font-size: 0.8rem;
        font-weight: 700;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: rgba(255, 255, 255, 0.8);
        text-decoration: none;
        transition: color 0.2s;
    }

    /* As on the game page: the publisher is a link to its titles */
    .hero-publisher:hover {
        color: #fff;
        text-decoration: underline;
        text-underline-offset: 0.25em;
    }

    .hero-badge {
        display: inline-flex;
        align-items: center;
        align-self: flex-start;
        gap: 0.5rem;
        background: var(--dynamic-primary);
        color: white;
        padding: 6px 16px;
        border-radius: 99px;
        font-size: 0.8rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.5px;
    }

    .hero-carousel h2 {
        font-size: clamp(2rem, 1.2rem + 3vw, 3.5rem);
        font-weight: 900;
        letter-spacing: -0.03em;
        text-wrap: balance;
        margin: 0;
        line-height: 1.05;
        color: #ffffff;
        /* Replaced generic black shadow with a heavily themed deep shadow */
        text-shadow: 0 4px 24px color-mix(in srgb, var(--dynamic-primary) 60%, rgba(0, 0, 0, 0.9));
        display: -webkit-box;
        -webkit-line-clamp: 3;
        line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
        /* Room for descenders and the glyphs' tops, which a clamp would shave off */
        padding-block: 0.08em;
    }

    .hero-performance {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        flex-wrap: wrap;
    }

    /* Modern Themed Glassmorphism Badges */
    .perf-mode {
        opacity: 0.75;
        font-weight: 500;
    }

    .perf-glass-badge {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 6px 14px;
        /* Mixes primary color into a dark semi-transparent base */
        background: color-mix(in srgb, var(--dynamic-primary) 25%, rgba(0, 0, 0, 0.5));
        color: white;
        border-radius: 12px;
        font-size: 0.85rem;
        font-weight: 600;
        -webkit-backdrop-filter: blur(12px);
        backdrop-filter: blur(12px);
        /* Subtle themed border */
        border: 1px solid color-mix(in srgb, var(--dynamic-primary) 40%, rgba(255, 255, 255, 0.15));
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
    }

    .hero-actions {
        margin-top: 0.5rem;
    }

    .hero-cta {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        padding: 12px 28px;
        border-radius: 14px;
        font-weight: 700;
        font-size: 1rem;
        text-decoration: none;
        transition: all 0.2s ease;
    }

    .primary-cta {
        background-color: white;
        color: black;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.2);
        border: 1px solid transparent;
    }

    .primary-cta:hover {
        transform: translateY(-3px) scale(1.02);
        /* Beautiful colored glow based on the game's theme when hovering */
        box-shadow: 0 12px 24px color-mix(in srgb, var(--dynamic-primary) 40%, transparent);
    }

    .hero-controls {
        position: absolute;
        bottom: 1.25rem;
        left: 3rem;
        z-index: 2;
        display: flex;
        align-items: center;
        gap: 1.5rem;
    }

    .nav-buttons {
        display: flex;
        gap: 0.5rem;
    }

    .control-btn {
        /* Themed glass for the buttons */
        background: color-mix(in srgb, var(--dynamic-primary) 15%, rgba(0, 0, 0, 0.4));
        backdrop-filter: blur(8px);
        border: 1px solid color-mix(in srgb, var(--dynamic-primary) 30%, rgba(255, 255, 255, 0.1));
        color: white;
        border-radius: 50%;
        width: 40px;
        height: 40px;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: all 0.2s;
    }

    .control-btn:hover {
        background: var(--dynamic-primary);
        transform: scale(1.1);
        box-shadow: 0 4px 12px color-mix(in srgb, var(--dynamic-primary) 50%, transparent);
    }

    /* The top border of the hero */
    .indicators {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        z-index: 3;
        display: flex;
        gap: 3px;
    }

    .slide-count {
        font-size: 0.75rem;
        font-weight: 600;
        color: rgba(255, 255, 255, 0.75);
        font-variant-numeric: tabular-nums;
        margin-right: 0.75rem;
        display: none;
    }

    /* A tall target around a thin bar: four pixels is too little to click */
    .indicator-bar {
        flex: 1;
        height: 14px;
        background: none;
        border: none;
        padding: 0;
        cursor: pointer;
        display: flex;
        align-items: flex-start;
    }

    .bar-track {
        position: relative;
        display: block;
        width: 100%;
        height: 4px;
        background: rgba(255, 255, 255, 0.22);
        overflow: hidden;
        transition: height 0.15s;
    }

    .indicator-bar:hover .bar-track {
        height: 6px;
    }

    .progress-fill {
        position: absolute;
        top: 0;
        left: 0;
        height: 100%;
        width: 0%;
        background-color: #fff;
    }

    .indicator-bar.done .progress-fill {
        width: 100%;
    }

    .indicator-bar.active .progress-fill {
        animation: progress 6s linear forwards;
    }

    .indicator-bar.paused .progress-fill {
        animation-play-state: paused;
    }

    @keyframes progress {
        from { width: 0%; }
        to { width: 100%; }
    }

    @media (max-width: 768px) {
        .hero-carousel {
            /* Switch from a fixed height to a dynamic one to prevent text overflow */
            height: auto;
            min-height: 500px;
            border-radius: 0; /* Bleed to the edges of the screen */
        }
        
        .carousel-track {
            /* Ensures horizontal swiping doesn't trigger browser "back/forward" navigation */
            touch-action: pan-y pinch-zoom;
        }
        
        .carousel-slide {
            /* Tighter side padding, room for controls at the bottom and the cartridge above the text.
               The cartridge is sized in real millimetres, which are larger on a phone than the
               default, so the room is worked out from the same figure: its top offset (1.5rem),
               its height (about 33 mm with the tab beneath it) and a gap before the text */
            padding: calc(1.5rem + 33 * var(--real-mm, 3.7795px) + 1rem) 1.25rem 4.5rem;
        }

        /* Above the text, in the middle, rather than beside it, and inside the panel */
        .hero-cart {
            top: 1.5rem;
            bottom: auto;
            right: 50%;
            translate: 50% 0;
            width: calc(21 * var(--real-mm, 3.7795px));
        }

        .hero-eyebrow {
            justify-content: center;
        }

        .hero-content {
            max-width: 100%;
            align-items: center; /* Forces all flex children to the center */
            text-align: center;
        }

        .hero-carousel h2 {
            /* Rescales better on small screens */
            font-size: clamp(1.75rem, 8vw, 2.25rem); 
            /* MAGIC CSS: Prevents awkward widows (e.g., "The Legend of / Zelda" becomes stacked evenly) */
            text-wrap: balance; 
        }

        .hero-performance {
            justify-content: center;
            gap: 0.4rem; /* Tighter spacing so badges don't wrap to 3 lines */
        }
        
        .perf-mode {
        opacity: 0.75;
        font-weight: 500;
    }

    .perf-glass-badge {
            font-size: 0.75rem; /* Slightly smaller to fit on narrow screens */
            padding: 4px 10px;
        }

        .hero-actions { 
            width: 100%; 
            margin-top: 1rem;
        }
        
        .hero-cta { 
            width: 100%; 
            justify-content: center; 
        }

        .hero-controls {
            right: 0;
            left: 0;
            bottom: 1.5rem;
            justify-content: center;
            padding: 0 1.5rem; /* Padding prevents bars from touching screen edges */
        }

        .nav-buttons { 
            display: none; /* Hide arrows, mobile users intuitively swipe */
        }
        
        .slide-count {
            display: inline-block;
            margin-right: 0;
        }
        
        .indicators {
            gap: 2px;
        }

        .bar-track {
            height: 3px;
        }
    }
</style>