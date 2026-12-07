<script>
	import CartridgeItem from '../../CartridgeItem.svelte'
	import { onMount, untrack } from 'svelte'
	import { enhance } from '$app/forms'
	import { browser } from '$app/environment'
	import { draftsStore } from '$lib/stores'
	import { getDraft, deleteDraft } from '$lib/indexedDB'
	import {
		generateChangeSummary,
		EMPTY_ROW_NOTE,
		pruneEmptyValues,
		isProfileEmpty,
		isGraphicsEmpty,
	} from '$lib/utils.js'

	import Icon from '@iconify/svelte'
	import { isSwitch2Id } from '$lib/platform'
	import Celebrate from '$lib/components/Celebrate.svelte'
	import PerformanceTab from './components/PerformanceTab.svelte'
	import GraphicsTab from './components/GraphicsTab.svelte'
	import YoutubeTab from './components/YoutubeTab.svelte'
	import GroupingTab from './components/GroupingTab.svelte'

	let { data, form } = $props()
	let celebrating = $state(true)
	const isSwitch2 = $derived(isSwitch2Id(data.id))

	const {
		id,
		name,
		preview,
		groupId,
		allTitlesInGroup,
		existingPerformance,
		existingGraphics,
		existingYoutubeLinks,
		shas,
	} = $derived(data)

	let performanceProfiles = $state([])

	/**
	 * The frame rates the preview cartridge shows: from the newest version that has
	 * any filled in, else the first. Read through a short delay, so typing a number
	 * repaints the cartridge once the typing pauses and not on every key
	 */
	const previewNumbers = $derived.by(() => {
		const withData = performanceProfiles.filter(
			(p) => Number(p.profiles?.docked?.target_fps) > 0 || Number(p.profiles?.handheld?.target_fps) > 0,
		)
		// Highest version first, comparing each dotted part as a number
		const newest = [...(withData.length ? withData : performanceProfiles)].sort((a, b) => {
			const pa = String(a.gameVersion).split('.').map((n) => parseInt(n, 10) || 0)
			const pb = String(b.gameVersion).split('.').map((n) => parseInt(n, 10) || 0)
			for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
				if ((pb[i] || 0) !== (pa[i] || 0)) return (pb[i] || 0) - (pa[i] || 0)
			}
			return 0
		})[0]
		const fps = (/** @type {any} */ v) => (Number(v) > 0 ? Number(v) : null)
		return {
			docked: fps(newest?.profiles?.docked?.target_fps),
			handheld: fps(newest?.profiles?.handheld?.target_fps),
		}
	})
	let shownNumbers = $state({ docked: null, handheld: null })
	$effect(() => {
		const next = previewNumbers
		const timer = setTimeout(() => { shownNumbers = next }, 250)
		return () => clearTimeout(timer)
	})

	const previewData = $derived({
		id,
		names: preview?.names ?? [name],
		iconUrl: preview?.iconUrl ?? null,
		bannerUrl: preview?.bannerUrl ?? null,
		regions: preview?.regions ?? [],
		publisher: preview?.publisher ?? null,
		performance: {
			docked: { target_fps: shownNumbers.docked },
			handheld: { target_fps: shownNumbers.handheld },
		},
	})
	let graphicsData = $state(/** @type {any} */ ({}))
	let youtubeLinks = $state([])
	let updatedGroup = $state([])

	let isSubmitting = $state(false)
	let showConfirmation = $state(false)
	let formElement = $state(/** @type {HTMLFormElement | null} */ (null))
	let activeTab = $state('performance')

	let groupingSearchInput = $state('')
	let groupingSearchResults = $state([])
	let groupingSearchLoading = $state(false)
	let groupingDebounceTimer

	function sanitizeGraphics (g = {}) {
		const framerateDefaults = {
			additionalLocks: [],
			apiBuffering: 'Unknown',
		}
		const resolutionDefaults = { notes: '', multipleResolutions: [''] }
		const defaults = {
			resolution: resolutionDefaults,
			framerate: {},
			custom: {},
		}

		const sanitizeMode = (modeData = {}) => {
			const framerate = {
				...framerateDefaults,
				...(modeData.framerate || {}),
			}
			framerate.additionalLocks = (framerate.additionalLocks || []).map(
				(lock) => ({
					lockType: 'API',
					targetFps: '',
					notes: '',
					...lock,
				}),
			)
			const resolution = {
				...resolutionDefaults,
				...(modeData.resolution || {}),
			}
			if (
				!Array.isArray(resolution.multipleResolutions) ||
				resolution.multipleResolutions.length === 0
			) {
				resolution.multipleResolutions = ['']
			}

			return {
				...defaults,
				...modeData,
				resolution,
				framerate,
			}
		}

		return {
			docked: sanitizeMode(g?.docked),
			handheld: sanitizeMode(g?.handheld),
			shared: g?.shared || {},
		}
	}

	function formatPerfResolution (modeData) {
		if (!modeData) return 'N/A'
		switch (modeData.resolution_type) {
			case 'Fixed':
				return `Fixed at ${modeData.resolution || 'N/A'}`
			case 'Dynamic':
				if (!modeData.min_res && !modeData.max_res) return 'Dynamic'
				return `Dynamic ${modeData.min_res || '?'} ~ ${modeData.max_res || '?'}`
			case 'Multiple Fixed':
				return `Multiple: ${
					modeData.resolutions
						?.split(',')
						.filter(Boolean)
						.map((r) => r.trim())
						.join(', ') || 'N/A'
				}`
			default:
				return 'N/A'
		}
	}

	function formatPerfFramerate (modeData) {
		if (!modeData) return 'N/A'
		return modeData.target_fps
			? `${modeData.fps_behavior} ${modeData.target_fps} FPS`
			: modeData.fps_behavior || 'N/A'
	}

	function formatGfxResolution (resData) {
		if (!resData) return 'N/A'
		switch (resData.resolutionType) {
			case 'Fixed':
				return `Fixed at ${resData.fixedResolution || 'N/A'}`
			case 'Dynamic':
				const min = resData.minResolution || '?'
				const max = resData.maxResolution || '?'
				if (min === '?' && max === '?') return 'Dynamic'
				return `Dynamic, ${min} to ${max}`
			case 'Multiple Fixed':
				return (
					resData.multipleResolutions?.filter(Boolean).join(', ') ||
					'N/A'
				)
			default:
				return 'N/A'
		}
	}

	function formatGfxFramerate (fpsData) {
		if (!fpsData) return 'N/A'
		switch (fpsData.lockType) {
			case 'Unlocked':
				return 'Unlocked'
			case 'API':
				return `API Locked to ${fpsData.targetFps} FPS`
			case 'Custom':
				return `Custom Lock to ${fpsData.targetFps} FPS`
			default:
				return 'N/A'
		}
	}

	untrack(() => {
		const sanitizedInitialPerformance = (existingPerformance || []).map(
			(p) => {
				const defaultMode = {
					resolution_type: 'Fixed',
					fps_behavior: 'Locked',
					resolution: '',
					resolutions: '',
					min_res: '',
					max_res: '',
					resolution_notes: '',
					target_fps: '',
					fps_notes: '',
				}
				const docked = {
					...defaultMode,
					...(p.profiles?.docked || {}),
				}
				const handheld = {
					...defaultMode,
					...(p.profiles?.handheld || {}),
				}
				return { ...p, profiles: { docked, handheld, ...(p.profiles?.game_key_card ? { game_key_card: true } : {}) } }
			},
		)

		performanceProfiles = structuredClone(sanitizedInitialPerformance)
		graphicsData = sanitizeGraphics(existingGraphics?.settings)
		youtubeLinks = structuredClone(existingYoutubeLinks || [])
		updatedGroup = structuredClone(allTitlesInGroup || [])
	})

	const changeSummary = $derived(
		generateChangeSummary(
			{
				originalPerformance: existingPerformance,
				originalGraphics: existingGraphics,
				originalYoutubeLinks: existingYoutubeLinks,
				originalGroup: allTitlesInGroup,
			},
			{
				performanceProfiles,
				graphicsData: pruneEmptyValues(graphicsData),
				youtubeLinks,
				updatedGroup,
			},
		),
	)
	const hasMeaningfulChanges = $derived(
		changeSummary.length > 0 &&
			!changeSummary.every((s) => s.includes(EMPTY_ROW_NOTE)),
	)

	onMount(async () => {
		const savedDraft = await getDraft(id)
		if (savedDraft) {
			const rawProfiles = savedDraft.performanceProfiles || []
			performanceProfiles = rawProfiles.map((p) => {
				const defaultMode = {
					resolution_type: 'Fixed',
					fps_behavior: 'Locked',
					resolution: '',
					resolutions: '',
					min_res: '',
					max_res: '',
					resolution_notes: '',
					target_fps: '',
					fps_notes: '',
				}
				return {
					...p,
					profiles: {
						docked: {
							...defaultMode,
							...(p.profiles?.docked || {}),
						},
						handheld: {
							...defaultMode,
							...(p.profiles?.handheld || {}),
						},
						...(p.profiles?.game_key_card ? { game_key_card: true } : {}),
					},
				}
			})
			updatedGroup = savedDraft.group || []
			graphicsData = sanitizeGraphics(savedDraft.graphics)
			youtubeLinks = savedDraft.youtube || []
		}
		if (performanceProfiles.length === 0) addNewVersion()
	})

	$effect(() => {
		if (!browser) return
		const dataToSave = {
			name,
			performanceProfiles,
			graphics: graphicsData,
			youtube: youtubeLinks,
			group: updatedGroup,
		}
		const timer = setTimeout(
			() => draftsStore.save(id, JSON.parse(JSON.stringify(dataToSave))),
			500,
		)
		return () => clearTimeout(timer)
	})

	function addNewVersion () {
		let nextVersion = '1.0.0'
		if (performanceProfiles.length > 0) {
			const getVersionParts = (v) =>
				(v.match(/[\d.]+/)?.[0] || '0').split('.').map(Number)
			const latestProfile = [...performanceProfiles]
				.filter((p) => p.gameVersion)
				.sort((a, b) => {
					const partsA = getVersionParts(a.gameVersion)
					const partsB = getVersionParts(b.gameVersion)
					for (
						let i = 0;
						i < Math.max(partsA.length, partsB.length);
						i++
					) {
						if ((partsB[i] || 0) !== (partsA[i] || 0))
							return (partsB[i] || 0) - (partsA[i] || 0)
					}
					return 0
				})[0]
			if (latestProfile) {
				const parts = getVersionParts(latestProfile.gameVersion)
				while (parts.length < 3) parts.push(0)
				parts[parts.length - 1]++
				nextVersion = parts.join('.')
			}
		}
		performanceProfiles.push({
			gameVersion: nextVersion,
			suffix: '',
			profiles: {
				docked: {
					resolution_type: 'Fixed',
					fps_behavior: 'Locked',
					resolution: '',
					resolutions: '',
					min_res: '',
					max_res: '',
					resolution_notes: '',
					target_fps: '',
					fps_notes: '',
				},
				handheld: {
					resolution_type: 'Fixed',
					fps_behavior: 'Locked',
					resolution: '',
					resolutions: '',
					min_res: '',
					max_res: '',
					resolution_notes: '',
					target_fps: '',
					fps_notes: '',
				},
			},
		})
	}
	function removeVersion (idToRemove) {
		performanceProfiles = performanceProfiles.filter(
			(p) => p.id !== idToRemove,
		)
	}

	function addResolution (mode) {
		const resolution = graphicsData[mode].resolution
		if (!resolution.multipleResolutions) {
			resolution.multipleResolutions = []
		}
		resolution.multipleResolutions.push('')
	}

	function removeResolution (mode, index) {
		graphicsData[mode].resolution.multipleResolutions.splice(index, 1)
	}

	function addAdditionalLock (mode) {
		const framerate = graphicsData[mode].framerate
		if (!framerate.additionalLocks) {
			framerate.additionalLocks = []
		}
		framerate.additionalLocks.push({
			lockType: 'API',
			targetFps: '',
			notes: '',
		})
	}

	function removeAdditionalLock (mode, index) {
		graphicsData[mode].framerate.additionalLocks.splice(index, 1)
	}

	function addGraphicsField (section, subkey) {
		const target = subkey
			? graphicsData[section][subkey]
			: graphicsData[section]
		if (!target) return
		target[''] = { value: '', notes: '' }
	}
	function updateGraphicsKey (section, oldKey, newKey, subkey) {
		const target = subkey
			? graphicsData[section][subkey]
			: graphicsData[section]
		if (!target || oldKey === newKey || newKey === '') return
		const value = target[oldKey]
		delete target[oldKey]
		target[newKey] = value
	}
	function removeGraphicsField (section, key, subkey) {
		const target = subkey
			? graphicsData[section][subkey]
			: graphicsData[section]
		if (target) delete target[key]
	}

	function addYoutubeLink () {
		youtubeLinks = [...youtubeLinks, { url: '', notes: '' }]
	}
	function removeYoutubeLink (index) {
		youtubeLinks.splice(index, 1)
		youtubeLinks = youtubeLinks
	}

	async function performGroupingSearch () {
		if (groupingSearchInput.length < 3) {
			groupingSearchResults = []
			return
		}
		groupingSearchLoading = true
		try {
			const res = await fetch(
				`/api/v1/games/search?q=${encodeURIComponent(groupingSearchInput)}`,
			)
			// A group never spans consoles, so the other console's titles are not offered
			if (res.ok) groupingSearchResults = (await res.json()).filter((/** @type {{ id: string }} */ t) => isSwitch2Id(t.id) === isSwitch2)
		} catch (e) {
			console.error('Search failed', e)
		} finally {
			groupingSearchLoading = false
		}
	}
	function handleGroupingSearchInput () {
		clearTimeout(groupingDebounceTimer)
		groupingDebounceTimer = setTimeout(performGroupingSearch, 300)
	}
	function isAlreadyInGroup (titleId) {
		return updatedGroup.some((t) => t.id === titleId)
	}
	function addToGroup (title) {
		if (!isAlreadyInGroup(title.id)) {
			updatedGroup = [...updatedGroup, title]
			groupingSearchInput = ''
			groupingSearchResults = []
		}
	}
	function removeFromGroup (titleId) {
		if (titleId === id) return // Prevent removing the primary title
		updatedGroup = updatedGroup.filter((t) => t.id !== titleId)
	}
</script>

<svelte:head>
	<title>Contribute Data for {name}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="page-container">
	<a href={`/title/${id}`} class="back-link">← Back to {name}</a>
	<h1>Contribute Data</h1>
	<p class="subtitle">
		Suggesting edits for <strong class="game-name">{name}</strong> ({id})
	</p>

	<div class="flow-note">
		<div class="flow-icon">
			<Icon icon="mdi:clock-outline" width="24" />
		</div>
		<div class="flow-content">
			<h3>What happens when you submit</h3>
			<p>
				Your contribution appears on the site straight away, marked
				<strong>"Pending"</strong>, and a pull request opens for review.
			</p>
		</div>
	</div>

	{#if form?.success && celebrating}
		<Celebrate
			title={form.progress?.unlocks ? 'A new badge is on its way' : 'Submitted!'}
			subtitle={form.progress?.unlocks ? 'It is yours the moment your pull request is merged.' : 'Your pull request is open. Thank you for adding what you know.'}
			badge={form.progress?.unlocks ?? null}
			big={!!form.progress?.unlocks}
			onclose={() => (celebrating = false)}
		/>
	{/if}

	{#if form?.success}
		<div class="success-message" role="alert">
			<Icon icon="mdi:check-decagram" aria-hidden="true" />
			<div class="success-content">
				<h2>Submission Successful!</h2>
				<p>
					Your contribution has been submitted for review. Thank you!
				</p>
				{#if form.progress}
					<div class="progress" aria-label="Progress toward your next badge">
						{#if form.progress.next}
							<p class="progress-line">
								Once it is merged you will have <strong>{form.progress.after}</strong> contributions.
								<strong>{form.progress.remaining}</strong> more for <strong>{form.progress.next.name}</strong>.
							</p>
							<div class="bar"><span style="width: {Math.round(form.progress.fraction * 100)}%"></span></div>
						{:else}
							<p class="progress-line">Every badge is yours already. Thank you!</p>
						{/if}
					</div>
				{/if}
				<div class="success-actions">
					<a
						href={form.prUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="cta-button">View Pull Request</a
					>
					<a href="/" class="secondary-button">Return Home</a>
				</div>
			</div>
		</div>
	{:else}
		<div class="with-preview">
		<form
			bind:this={formElement}
			method="POST"
			use:enhance={() => {
				isSubmitting = true
				showConfirmation = false
				return async ({ update }) => {
					await deleteDraft(id)
					await update()
					isSubmitting = false
				}
			}}
		>
			<!-- Hidden form data -->
			<input type="hidden" name="titleId" value={id} />
			<input type="hidden" name="gameName" value={name} />
			<input type="hidden" name="currentGroupId" value={groupId} />
			<input
				type="hidden"
				name="performanceData"
				value={JSON.stringify(
					performanceProfiles.map(({ _tempId, ...p }) => p),
				)}
			/>
			<input
				type="hidden"
				name="graphicsData"
				value={JSON.stringify(pruneEmptyValues(graphicsData) || {})}
			/>
			<input
				type="hidden"
				name="youtubeLinks"
				value={JSON.stringify(youtubeLinks)}
			/>
			<input
				type="hidden"
				name="updatedGroupData"
				value={JSON.stringify(updatedGroup)}
			/>
			<input
				type="hidden"
				name="originalGroupData"
				value={JSON.stringify(allTitlesInGroup)}
			/>
			<input
				type="hidden"
				name="originalPerformanceData"
				value={JSON.stringify(existingPerformance)}
			/>
			<input
				type="hidden"
				name="originalGraphicsData"
				value={JSON.stringify(existingGraphics)}
			/>
			<input
				type="hidden"
				name="originalYoutubeLinks"
				value={JSON.stringify(existingYoutubeLinks)}
			/>
			<input type="hidden" name="shas" value={JSON.stringify(shas)} />

			<div class="tabs">
				<button
					type="button"
					class:active={activeTab === 'performance'}
					onclick={() => (activeTab = 'performance')}
					>Performance</button
				>
				<button
					type="button"
					class:active={activeTab === 'graphics'}
					onclick={() => (activeTab = 'graphics')}>Graphics</button
				>
				<button
					type="button"
					class:active={activeTab === 'youtube'}
					onclick={() => (activeTab = 'youtube')}>YouTube</button
				>
				<button
					type="button"
					class:active={activeTab === 'grouping'}
					onclick={() => (activeTab = 'grouping')}>Grouping</button
				>
			</div>

			<div class="tab-content">
				{#if activeTab === 'performance'}
					<PerformanceTab
						bind:performanceProfiles
						{addNewVersion}
						{removeVersion}
						{isSwitch2}
					/>
				{/if}
				{#if activeTab === 'graphics'}
					<GraphicsTab
						bind:graphicsData
						{addResolution}
						{removeResolution}
						{addAdditionalLock}
						{removeAdditionalLock}
						{addGraphicsField}
						{updateGraphicsKey}
						{removeGraphicsField}
					/>
				{/if}
				{#if activeTab === 'youtube'}
					<YoutubeTab
						bind:youtubeLinks
						{addYoutubeLink}
						{removeYoutubeLink}
					/>
				{/if}
				{#if activeTab === 'grouping'}
					<GroupingTab
						bind:updatedGroup
						bind:groupingSearchInput
						bind:groupingSearchResults
						bind:groupingSearchLoading
						{handleGroupingSearchInput}
						{addToGroup}
						{removeFromGroup}
						{isAlreadyInGroup}
						{id}
					/>
				{/if}
			</div>

			<div class="form-footer">
				{#if form?.error}
					<div class="error-message" role="alert">
						Error: {form.error}
					</div>
				{/if}
				<button
					class="submit-button"
					type="button"
					onclick={() => (showConfirmation = true)}
					disabled={isSubmitting || !hasMeaningfulChanges}
				>
					{#if isSubmitting}
						<Icon icon="line-md:loading-loop" /> Submitting...
					{:else if !hasMeaningfulChanges}
						No Changes Detected
					{:else}
						Submit for Review
					{/if}
				</button>
			</div>
		</form>

		<!-- What the data will look like on its cartridge, as it is typed -->
		<aside class="preview" aria-label="Cartridge preview">
			<div class="preview-cart">
				<CartridgeItem titleData={previewData} hero />
			</div>
			<p class="preview-note">
				{#if shownNumbers.docked || shownNumbers.handheld}
					This is how the frame rates will look on the cartridge.
				{:else}
					Fill in a target frame rate and it appears here, on the
					cartridge, as you type.
				{/if}
			</p>
		</aside>
		</div>
	{/if}
</main>

{#if showConfirmation}
	<div
		class="modal-overlay"
		onclick={() => (showConfirmation = false)}
		onkeydown={(e) => e.key === 'Escape' && (showConfirmation = false)}
		role="presentation"
	>
		<div
			class="modal-content"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}
			role="dialog"
			aria-modal="true"
			aria-label="Confirm Submission"
			tabindex="-1"
		>
			<div class="modal-header">
				<h2>Confirm Your Submission</h2>
				<button
					class="close-btn"
					onclick={() => (showConfirmation = false)}
					aria-label="Close"><Icon icon="mdi:close" /></button
				>
			</div>
			<div class="modal-body">
				<div class="summary-box">
					<h4>Summary of Changes</h4>
					<ul>
						{#each changeSummary as change}<li>{change}</li>{/each}
					</ul>
				</div>
				{#each performanceProfiles as profile (profile.id || profile.tempId)}
					{#if !isProfileEmpty(profile)}
						<div class="preview-section">
							<h4>Performance: Version {profile.gameVersion}</h4>
							<div class="preview-card">
								<div class="mode-section">
									<h5 class="perf-mode-title">Docked</h5>
									<div class="perf-grid">
										<div class="perf-item">
											<p class="label">Resolution</p>
											<p class="value">
												{formatPerfResolution(
													profile.profiles.docked,
												)}
											</p>
										</div>
										<div class="perf-item">
											<p class="label">Framerate</p>
											<p class="value">
												{formatPerfFramerate(
													profile.profiles.docked,
												)}
											</p>
										</div>
									</div>
								</div>
								<div class="mode-section perf-mode-separator">
									<h5 class="perf-mode-title">Handheld</h5>
									<div class="perf-grid">
										<div class="perf-item">
											<p class="label">Resolution</p>
											<p class="value">
												{formatPerfResolution(
													profile.profiles.handheld,
												)}
											</p>
										</div>
										<div class="perf-item">
											<p class="label">Framerate</p>
											<p class="value">
												{formatPerfFramerate(
													profile.profiles.handheld,
												)}
											</p>
										</div>
									</div>
								</div>
							</div>
						</div>
					{/if}
				{/each}
				{#if !isGraphicsEmpty(graphicsData)}
					<div class="preview-section">
						<h4>Graphics Settings</h4>
						<div class="preview-card">
							<div class="mode-section">
								<h5 class="perf-mode-title">Docked</h5>
								<div class="perf-grid">
									{#if graphicsData.docked.resolution}
										<div class="perf-item">
											<p class="label">Resolution</p>
											<p class="value">
												{formatGfxResolution(
													graphicsData.docked
														.resolution,
												)}
											</p>
										</div>
									{/if}
									{#if graphicsData.docked.framerate}
										<div class="perf-item">
											<p class="label">Framerate</p>
											<p class="value">
												{formatGfxFramerate(
													graphicsData.docked
														.framerate,
												)}
											</p>
											<p class="label">
												{graphicsData.docked.framerate
													.apiBuffering} Buffer
											</p>
										</div>
									{/if}
									{#each Object.entries(graphicsData.docked.custom || {}) as [key, data]}
										<div class="perf-item">
											<p class="label">{key}</p>
											<p class="value">{data.value}</p>
										</div>
									{/each}
								</div>
							</div>
							<div class="mode-section perf-mode-separator">
								<h5 class="perf-mode-title">Handheld</h5>
								<div class="perf-grid">
									{#if graphicsData.handheld.resolution}
										<div class="perf-item">
											<p class="label">Resolution</p>
											<p class="value">
												{formatGfxResolution(
													graphicsData.handheld
														.resolution,
												)}
											</p>
										</div>
									{/if}
									{#if graphicsData.handheld.framerate}
										<div class="perf-item">
											<p class="label">Framerate</p>
											<p class="value">
												{formatGfxFramerate(
													graphicsData.handheld
														.framerate,
												)}
											</p>
											<p class="label">
												{graphicsData.handheld.framerate
													.apiBuffering} Buffer
											</p>
										</div>
									{/if}
									{#each Object.entries(graphicsData.handheld.custom || {}) as [key, data]}
										<div class="perf-item">
											<p class="label">{key}</p>
											<p class="value">{data.value}</p>
										</div>
									{/each}
								</div>
							</div>
							{#if Object.keys(graphicsData.shared || {}).length > 0}
								<div class="mode-section perf-mode-separator">
									<h5 class="perf-mode-title">Shared</h5>
									<div class="perf-grid">
										{#each Object.entries(graphicsData.shared || {}) as [key, data]}
											<div class="perf-item">
												<p class="label">{key}</p>
												<p class="value">
													{data.value}
												</p>
											</div>
										{/each}
									</div>
								</div>
							{/if}
						</div>
					</div>
				{/if}
			</div>
			<div class="modal-footer">
				<button
					class="cancel-btn"
					onclick={() => (showConfirmation = false)}>Cancel</button
				>
				<button
					class="confirm-btn"
					onclick={() => formElement?.requestSubmit()}
					>Confirm & Submit</button
				>
			</div>
		</div>
	</div>
{/if}

<style>
	/* --- Main Layout & Common --- */
	.page-container {
		max-width: 1120px;
		margin: 0 auto;
		padding: 1.5rem 1.5rem 8rem;
	}

	/* Everything except the form and its preview keeps the width it always had */
	.page-container > :not(.with-preview) {
		max-width: 852px;
	}

	.with-preview {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	/* On a narrow screen the preview comes first, above the tabs */
	.preview {
		order: -1;
		display: flex;
		align-items: center;
		gap: 1.25rem;
		padding: 1rem 1.25rem;
		background: var(--surface-color);
		border: 1px solid var(--border-color);
		border-radius: var(--radius-lg);
	}

	.preview-cart {
		flex: none;
		width: 7.5rem;
		--cart-max: 100%;
	}

	.preview-note {
		margin: 0;
		font-size: 0.9rem;
		line-height: 1.5;
		color: var(--text-secondary);
	}

	@media (min-width: 1100px) {
		.with-preview {
			display: grid;
			grid-template-columns: minmax(0, 852px) 1fr;
			align-items: start;
			gap: 2rem;
		}

		.preview {
			order: 0;
			position: sticky;
			top: 5.5rem;
			flex-direction: column;
			text-align: center;
			padding: 1.5rem 1rem;
		}

		.preview-cart { width: min(100%, 11rem); }
	}

	/* --- Beta Banner --- */
	.flow-note {
		display: flex;
		gap: 1rem;
		background: color-mix(
			in srgb,
			var(--primary-color) 10%,
			var(--surface-color)
		);
		border: 1px solid
			color-mix(in srgb, var(--primary-color) 30%, transparent);
		border-radius: var(--radius-lg);
		padding: 1rem 1.25rem;
		margin-bottom: 2rem;
		align-items: center;
	}

	.flow-icon {
		color: var(--primary-color);
		background: color-mix(in srgb, var(--primary-color) 15%, transparent);
		padding: 0.75rem;
		border-radius: var(--radius-md);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.flow-content h3 {
		margin: 0 0 0.25rem 0;
		font-size: 1.1rem;
		color: var(--text-primary);
	}

	.flow-content p {
		margin: 0;
		font-size: 0.95rem;
		color: var(--text-secondary);
		line-height: 1.4;
	}

	.flow-content strong {
		color: var(--primary-color);
	}

	.back-link {
		display: inline-block;
		margin-bottom: 2rem;
		color: var(--text-secondary);
	}
	h1 {
		margin: 0;
		font-size: 2.5rem;
	}
	.subtitle {
		margin: 0.5rem 0 2.5rem;
		font-size: 1.1rem;
		color: var(--text-secondary);
	}
	.game-name {
		color: var(--primary-color);
	}

	/* --- Tabs --- */
	.tabs {
		border-bottom: 2px solid var(--border-color);
		margin-bottom: 2rem;
		overflow-x: auto;
		white-space: nowrap;
		-webkit-overflow-scrolling: touch;
		scrollbar-width: none;
	}
	.tabs::-webkit-scrollbar {
		display: none;
	}
	.tabs button {
		display: inline-block;
		padding: 0.75rem 1.25rem;
		border: none;
		background: none;
		font-size: 1rem;
		font-weight: 500;
		color: var(--text-secondary);
		cursor: pointer;
		border-bottom: 2px solid transparent;
		margin-bottom: -2px;
	}
	.tabs button.active {
		color: var(--primary-color);
		border-color: var(--primary-color);
	}
	.tab-content {
		animation: fadeIn 0.3s ease;
	}
	@keyframes fadeIn {
		from {
			opacity: 0;
			transform: translateY(10px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	/* --- Footer & Submission --- */
	.form-footer {
		position: fixed;
		bottom: 0;
		left: 0;
		right: 0;
		display: flex;
		justify-content: flex-end;
		align-items: center;
		gap: 1rem;
		padding: 1rem 1.5rem;
		background-color: color-mix(
			in srgb,
			var(--surface-color) 90%,
			transparent
		);
		backdrop-filter: blur(8px);
		border-top: 1px solid var(--border-color);
		z-index: 10;
	}
	.submit-button {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.75rem 1.5rem;
		font-size: 1rem;
		font-weight: 600;
		color: var(--primary-action-text);
		background-color: var(--primary-color);
		border: none;
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.submit-button:disabled {
		opacity: 0.7;
		cursor: not-allowed;
	}
	.error-message {
		color: #ef4444;
		font-weight: 500;
	}

	/* --- Modal --- */
	.modal-overlay {
		position: fixed;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgba(0, 0, 0, 0.7);
		backdrop-filter: blur(4px);
		z-index: 100;
	}
	.modal-content {
		display: flex;
		flex-direction: column;
		width: 90%;
		max-width: 800px;
		max-height: 90vh;
		background-color: var(--background-color);
		border-radius: var(--radius-lg);
	}
	.modal-header,
	.modal-footer {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 1rem 1.5rem;
		border-bottom: 1px solid var(--border-color);
	}
	.modal-body {
		padding: 1.5rem;
		overflow-y: auto;
	}
	.summary-box {
		margin-bottom: 2rem;
		padding: 1rem 1.5rem;
		background-color: var(--input-bg);
		border-left: 4px solid var(--primary-color);
		border: 1px solid var(--border-color);
		border-radius: var(--radius-md);
	}
	.summary-box ul {
		list-style-type: disc;
		padding-left: 1.25rem;
	}
	.modal-footer {
		justify-content: flex-end;
		gap: 1rem;
		border-top: 1px solid var(--border-color);
	}
	.cancel-btn,
	.confirm-btn {
		padding: 0.6rem 1.2rem;
		font-weight: 600;
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.cancel-btn {
		background-color: var(--input-bg);
		color: var(--text-primary);
		border: 1px solid var(--border-color);
	}
	.confirm-btn {
		background-color: var(--primary-color);
		color: var(--primary-action-text);
		border: none;
	}

	/* --- Modal Preview Styles --- */
	.preview-section {
		margin-bottom: 2rem;
	}
	.preview-section h4 {
		font-size: 1.2rem;
		font-weight: 600;
		margin-bottom: 1rem;
		padding-bottom: 0.75rem;
		border-bottom: 1px solid var(--border-color);
	}
	.preview-card {
		padding: 1.5rem;
		background-color: var(--surface-color);
		border: 1px solid var(--border-color);
		border-radius: var(--radius-lg);
	}
	.mode-section + .mode-section {
		margin-top: 1.5rem;
		padding-top: 1.5rem;
		border-top: 1px solid var(--border-color);
	}
	.perf-mode-title {
		font-size: 1.1rem;
		font-weight: 600;
		margin: 0 0 1rem;
	}
	.perf-grid {
		display: grid;
		gap: 1rem;
	}
	@media (min-width: 640px) {
		.perf-grid {
			grid-template-columns: 1fr 1fr;
		}
	}
	.perf-item p {
		margin: 0;
	}
	.perf-item .label {
		font-size: 0.8rem;
		color: var(--text-secondary);
		margin-bottom: 0.25rem;
	}
	.perf-item .value {
		font-weight: 500;
		color: var(--text-primary);
	}

	/* --- Success Message --- */
	.success-message {
		display: flex;
		gap: 1.5rem;
		padding: 1.5rem;
		background-color: var(--surface-color);
		border: 1px solid var(--border-color);
		border-left: 4px solid #4ade80;
		border-radius: var(--radius-lg);
	}
	.success-message > :global(svg) {
		flex-shrink: 0;
		margin-top: 0.25rem;
		font-size: 2.5rem;
		color: #4ade80;
	}
	.success-message h2 {
		margin: 0 0 0.5rem;
	}
	.success-message p {
		margin-bottom: 1.5rem;
		color: var(--text-secondary);
	}
	.success-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
	}
	.cta-button,
	.secondary-button {
		display: inline-block;
		padding: 10px 20px;
		font-weight: 600;
		border-radius: var(--radius-md);
		text-decoration: none;
	}
	.cta-button {
		background-color: var(--primary-color);
		color: var(--primary-action-text);
	}
	.secondary-button {
		background-color: var(--surface-color);
		color: var(--text-primary);
		border: 1px solid var(--border-color);
	}

	.progress { margin: 0.5rem 0 1rem; }
	.progress-line { margin: 0 0 0.5rem; font-size: 0.92rem; color: var(--text-secondary); }
	.progress-line strong { color: var(--text-primary); }
	.bar { height: 8px; border-radius: 99px; background: var(--input-bg); overflow: hidden; max-width: 22rem; }
	.bar span { display: block; height: 100%; border-radius: inherit; background: var(--primary-color); animation: fill 1.2s 0.3s cubic-bezier(0.2, 0.7, 0.2, 1) backwards; }
	@keyframes fill { from { width: 0 !important; } }
</style>
