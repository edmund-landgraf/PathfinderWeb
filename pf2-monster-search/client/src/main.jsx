import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import SwaggerUI from 'swagger-ui-react';
import { Search, RotateCcw, ExternalLink, Image as ImageIcon, BookOpen, Award, Package, UserRound, Settings, Plus, Clipboard, Link as LinkIcon } from 'lucide-react';
import remarkGfm from 'remark-gfm';
import 'swagger-ui-react/swagger-ui.css';
import {
  extractMarkdownDescriptionMonster,
  extractMarkdownRemainderMonster,
  extractMarkdownDescriptionFeatsEquipSpells,
  extractMarkdownRemainderFeatsEquipSpells,
  htmlStatBlockToText,
  looksLikeHtmlStatBlock
} from './markdownExtract.js';
import { utilitiesUpdatesDescription, webUpdatesDescription } from './updatesDescriptions.js';
import { imageLibraryEntries } from './imagesLibrary.js';
import './styles.css';
import ArtReviewPanel from './ArtReviewPanel.jsx';
import { buildPf2StatCardSvg } from './statcard/buildPf2StatCard.js';
import { buildPf2EquipmentStatCardSvg } from './statcard/buildPf2EquipmentStatCard.js';
import { buildAonFeatHtml, buildAonSpellHtml, buildPf2FeatStatCardSvg, buildPf2SpellStatCardSvg } from './statcard/buildPf2RulesStatCard.js';
import './aonBlocks.css';


async function copyText(value) {
  const text = String(value ?? '');
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.left = '-9999px';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

function useRowActionMenu() {
  const [menu, setMenu] = useState(null);

  useEffect(() => {
    if (!menu) return undefined;

    function close() {
      setMenu(null);
    }

    function handleKey(event) {
      if (event.key === 'Escape') close();
    }

    window.addEventListener('pointerdown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menu]);

  function openRowMenu(event, { id, link, idLabel }) {
    event.preventDefault();
    event.stopPropagation();
    setMenu({
      x: event.clientX,
      y: event.clientY,
      id,
      link: link || '',
      idLabel
    });
  }

  return { menu, openRowMenu, closeRowMenu: () => setMenu(null) };
}

function RowActionMenu({ menu, onClose }) {
  if (!menu) return null;

  return (
    <div
      className="rowActionMenu"
      style={{ left: menu.x, top: menu.y }}
      role="menu"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        role="menuitem"
        disabled={!menu.link}
        onClick={() => {
          void copyText(menu.link);
          onClose();
        }}
      >
        Get Link
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void copyText(menu.id);
          onClose();
        }}
      >
        {menu.idLabel}
      </button>
    </div>
  );
}

async function readApiError(res) {
  const text = await res.text();
  if (!text) return `Request failed (${res.status})`;

  try {
    const data = JSON.parse(text);
    if (typeof data.error === 'string' && data.error) return data.error;
    if (data.error) return JSON.stringify(data.error);
    return text;
  } catch {
    if (res.status === 413 || /entity too large/i.test(text)) {
      return 'Image is too large to accept. Try a smaller file.';
    }
    if (/^\s*</.test(text)) return `Request failed (${res.status})`;
    return text;
  }
}

async function copyTextToClipboard(text) {
  const value = String(text ?? '');
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

function placeContextMenu(x, y, width, height) {
  const pad = 8;
  const maxLeft = window.innerWidth - width - pad;
  const maxTop = window.innerHeight - height - pad;
  let left = Math.min(Math.max(pad, x), Math.max(pad, maxLeft));
  let top = y;
  if (top + height > window.innerHeight - pad) {
    const above = y - height;
    top = above >= pad ? above : Math.max(pad, maxTop);
  }
  return { left, top };
}

function RowContextMenu({ x, y, items, onClose, zIndex }) {
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos(placeContextMenu(x, y, width, height));
  }, [x, y, items]);

  useEffect(() => {
    function onPointerDown(event) {
      if (!menuRef.current?.contains(event.target)) onClose();
    }

    function onKeyDown(event) {
      if (event.key === 'Escape') onClose();
    }

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={menuRef}
      className="rowContextMenu"
      style={{
        left: pos?.left ?? x,
        top: pos?.top ?? y,
        zIndex,
        visibility: pos ? 'visible' : 'hidden'
      }}
      role="menu"
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          onClick={item.onClick}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body
  );
}

const API_FETCH_TIMEOUT_MS = Number(import.meta.env.VITE_API_TIMEOUT_MS || 130000);

async function fetchApi(url, options = {}) {
  return fetch(url, {
    ...options,
    credentials: 'include',
    signal: options.signal ?? AbortSignal.timeout(API_FETCH_TIMEOUT_MS)
  });
}

const HEAVY_DETAIL_FIELDS = ['RawHtml', 'RawText', 'RawMD', 'RawJson'];

async function fetchRecord(path) {
  const res = await fetchApi(path);
  if (!res.ok) throw new Error(await readApiError(res));
  return res.json();
}

function mergeHeavyFields(row, detail) {
  const next = { ...row };
  if (!detail || typeof detail !== 'object') return next;
  for (const key of HEAVY_DETAIL_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(detail, key)) next[key] = detail[key];
  }
  return next;
}

async function loadHeavyDetail(row, idField, path) {
  const detail = await fetchRecord(`${path}/${row[idField]}`);
  return mergeHeavyFields(row, detail);
}

const emptyFilters = {
  name: '',
  levelMin: '',
  levelMax: '',
  rarity: '',
  size: '',
  alignment: '',
  family: '',
  gameSystem: 'PF2',
  sourceBook: '',
  text: '',
  languages: '',
  skills: '',
  senses: '',
  speed: '',
  hpMin: '',
  hpMax: '',
  acMin: '',
  acMax: '',
  isUnique: '',
  missingArt: '',
  nameStartsWith: '',
  contentType: '',
  limit: '100'
};

const emptySpellFilters = {
  name: '',
  text: '',
  rankMin: '',
  rankMax: '',
  spellType: '',
  rarity: '',
  sourceBook: '',
  tradition: '',
  trait: '',
  actions: '',
  defense: '',
  duration: '',
  nameStartsWith: '',
  limit: '100'
};

const emptyFeatFilters = {
  name: '',
  text: '',
  levelMin: '',
  levelMax: '',
  featType: '',
  rarity: '',
  sourceBook: '',
  trait: '',
  pfs: '',
  isStandardAncestryFeat: '',
  nameStartsWith: '',
  limit: '100'
};

const emptyEquipmentFilters = {
  name: '',
  text: '',
  levelMin: '',
  levelMax: '',
  equipmentType: '',
  searchCategory: '',
  itemCategory: '',
  itemSubcategory: '',
  rarity: '',
  sourceBook: '',
  trait: '',
  pfs: '',
  price: '',
  bulk: '',
  priceMin: '',
  priceMax: '',
  weaponCategory: '',
  weaponGroup: '',
  weaponType: '',
  damageType: '',
  armorCategory: '',
  nameStartsWith: '',
  contentType: '',
  limit: '100'
};

const columns = [
  ['Name', 'Name'],
  ['Level', 'Level'],
  ['Rarity', 'Rarity'],
  ['Size', 'Size'],
  ['Alignment', 'Align'],
  ['Family', 'Family'],
  ['GameSystem', 'Game'],
  ['SourceType', 'Source Type'],
  ['SourceBook', 'Source'],
  ['HP', 'HP'],
  ['AC', 'AC'],
  ['Fortitude', 'Fort'],
  ['Reflex', 'Ref'],
  ['Will', 'Will'],
  ['Perception', 'Perc'],
  ['Speed', 'Speed'],
  ['Languages', 'Languages'],
  ['Skills', 'Skills']
];

const spellColumns = [
  ['Name', 'Name'],
  ['Rank', 'Rank'],
  ['SpellType', 'Type'],
  ['Traditions', 'Traditions'],
  ['Rarity', 'Rarity'],
  ['Traits', 'Traits'],
  ['SourceBook', 'Source'],
  ['Actions', 'Actions'],
  ['Defense', 'Defense'],
  ['RangeText', 'Range'],
  ['Area', 'Area'],
  ['Duration', 'Duration'],
  ['Summary', 'Summary']
];

const featColumns = [
  ['Name', 'Name'],
  ['Level', 'Level'],
  ['FeatType', 'Type'],
  ['Rarity', 'Rarity'],
  ['Traits', 'Traits'],
  ['SourceBook', 'Source'],
  ['PFS', 'PFS'],
  ['IsStandardAncestryFeat', 'Std Ancestry'],
  ['Summary', 'Summary']
];

const equipmentColumns = [
  ['Name', 'Name'],
  ['Level', 'Level'],
  ['EquipmentType', 'Type'],
  ['SearchCategory', 'Search'],
  ['ItemCategory', 'Category'],
  ['ItemSubcategory', 'Subcategory'],
  ['Rarity', 'Rarity'],
  ['Traits', 'Traits'],
  ['SourceBook', 'Source'],
  ['PriceText', 'Price'],
  ['BulkText', 'Bulk'],
  ['WeaponCategory', 'Weapon'],
  ['ArmorCategory', 'Armor'],
  ['Summary', 'Summary']
];

function buildQuery(filters, offset, sortBy, sortDir) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      params.set(key, String(value).trim());
    }
  }
  params.set('offset', String(offset));
  params.set('sortBy', sortBy);
  params.set('sortDir', sortDir);
  return params.toString();
}

function readCreatureSearchState() {
  const params = new URLSearchParams(window.location.search);
  const filters = { ...emptyFilters };
  for (const key of Object.keys(emptyFilters)) {
    if (params.has(key)) filters[key] = params.get(key) ?? '';
  }

  const sortByParam = params.get('sortBy');
  const sortBy = columns.some(([key]) => key === sortByParam) ? sortByParam : 'Name';
  const offset = Math.max(0, Number(params.get('offset')) || 0);

  return {
    filters,
    offset,
    sortBy,
    sortDir: params.get('sortDir') === 'desc' ? 'desc' : 'asc'
  };
}

function syncCreatureSearchUrl(filters, offset, sortBy, sortDir) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (key === 'gameSystem' && value === emptyFilters.gameSystem) continue;
    if (key === 'limit' && String(value) === emptyFilters.limit) continue;
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      params.set(key, String(value).trim());
    }
  }
  if (offset) params.set('offset', String(offset));
  if (sortBy !== 'Name') params.set('sortBy', sortBy);
  if (sortDir !== 'asc') params.set('sortDir', sortDir);

  const qs = params.toString();
  const next = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
  if (`${window.location.pathname}${window.location.search}` !== next) {
    window.history.replaceState(null, '', next);
  }
}

function isNestedPopoutOpen() {
  return Boolean(document.querySelector('.md-popout-backdrop, .image-popout-backdrop'));
}

function isEditableTarget(target) {
  const element = target instanceof Element ? target : null;
  if (!element) return false;
  return Boolean(element.closest('input, textarea, select, [contenteditable="true"]'));
}

function scrollResultRowIntoView(rowId) {
  requestAnimationFrame(() => {
    document.querySelector(`tr[data-row-id="${rowId}"]`)?.scrollIntoView({ block: 'nearest' });
  });
}

function getVisibleRowJumpSize() {
  const tableWrap = document.querySelector('.resultsPanel .tableWrap');
  const sampleRow = tableWrap?.querySelector('tbody tr[data-row-id]');
  if (!tableWrap || !sampleRow) return 10;

  const rowHeight = sampleRow.getBoundingClientRect().height;
  if (!rowHeight) return 10;

  return Math.max(1, Math.floor(tableWrap.clientHeight / rowHeight));
}

function useModalRowNavigation({ rows, activeRecord, onChange, idField }) {
  useEffect(() => {
    if (!activeRecord) return;

    function handleKeyDown(event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (isEditableTarget(event.target)) return;
      if (isNestedPopoutOpen()) return;

      const index = rows.findIndex((row) => row[idField] === activeRecord[idField]);
      if (index === -1) return;

      const nextIndex = event.key === 'ArrowLeft' ? index - 1 : index + 1;
      if (nextIndex < 0 || nextIndex >= rows.length) return;

      event.preventDefault();
      const nextRow = rows[nextIndex];
      onChange(nextRow);
      scrollResultRowIntoView(nextRow[idField]);
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [rows, activeRecord, onChange, idField]);
}

function useGridRowNavigation({ rows, selected, onChange, idField, enabled = true }) {
  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(event) {
      if (isEditableTarget(event.target)) return;
      if (isNestedPopoutOpen()) return;

      if (event.key === 'Home' || event.key === 'End') {
        if (rows.length === 0) return;

        const nextIndex = event.key === 'Home' ? 0 : rows.length - 1;
        const currentIndex = selected
          ? rows.findIndex((row) => row[idField] === selected[idField])
          : -1;
        if (currentIndex === nextIndex) return;

        event.preventDefault();
        const nextRow = rows[nextIndex];
        onChange(nextRow);
        scrollResultRowIntoView(nextRow[idField]);
        return;
      }

      if (!selected) return;

      const isUp = event.key === 'ArrowUp' || event.key === 'PageUp';
      const isDown = event.key === 'ArrowDown' || event.key === 'PageDown';
      if (!isUp && !isDown) return;

      const index = rows.findIndex((row) => row[idField] === selected[idField]);
      if (index === -1) return;

      const step = event.key === 'PageUp' || event.key === 'PageDown'
        ? getVisibleRowJumpSize()
        : 1;
      const nextIndex = isUp ? index - step : index + step;
      const clampedIndex = Math.max(0, Math.min(rows.length - 1, nextIndex));
      if (clampedIndex === index) return;

      event.preventDefault();
      const nextRow = rows[clampedIndex];
      onChange(nextRow);
      scrollResultRowIntoView(nextRow[idField]);
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [rows, selected, onChange, idField, enabled]);
}

function useGridPageNavigation({
  offset,
  limit,
  total,
  loading,
  onPrevPage,
  onNextPage,
  enabled = true
}) {
  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(event) {
      const isPrev = event.key === 'ArrowLeft';
      const isNext = event.key === 'ArrowRight';
      if (!isPrev && !isNext) return;
      if (isEditableTarget(event.target)) return;
      if (isNestedPopoutOpen()) return;
      if (loading) return;

      if (isPrev && offset > 0) {
        event.preventDefault();
        onPrevPage();
        return;
      }

      if (isNext && offset + limit < total) {
        event.preventDefault();
        onNextPage();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [offset, limit, total, loading, onPrevPage, onNextPage, enabled]);
}

function useModalEscape({
  onClose,
  isMDPopoutOpen,
  setIsMDPopoutOpen,
  isImagePopoutOpen,
  setIsImagePopoutOpen,
  isArtUploadOpen,
  setIsArtUploadOpen
}) {
  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key !== 'Escape') return;
      if (isEditableTarget(event.target)) return;

      if (isArtUploadOpen) {
        event.preventDefault();
        setIsArtUploadOpen(false);
        return;
      }

      if (isImagePopoutOpen) {
        event.preventDefault();
        setIsImagePopoutOpen(false);
        return;
      }

      if (isMDPopoutOpen) {
        event.preventDefault();
        setIsMDPopoutOpen(false);
        return;
      }

      event.preventDefault();
      onClose();
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [
    onClose,
    isMDPopoutOpen,
    setIsMDPopoutOpen,
    isImagePopoutOpen,
    setIsImagePopoutOpen,
    isArtUploadOpen,
    setIsArtUploadOpen
  ]);
}

function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function TextInput({ value, onChange, placeholder }) {
  return <input value={value} placeholder={placeholder || ''} onChange={e => onChange(e.target.value)} />;
}

function SelectInput({ value, onChange, options, placeholder }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{placeholder || 'Any'}</option>
      {options.map(x => <option key={`${x.id}-${x.name}`} value={x.name}>{x.name}</option>)}
    </select>
  );
}

function BoolSelect({ value, onChange }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)}>
      <option value="">Any</option>
      <option value="true">Yes</option>
      <option value="false">No</option>
    </select>
  );
}

const alphabetLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function AlphabetBar({ value, onChange, disabled }) {
  const selected = value || '';

  return (
    <div className="letterBar" role="radiogroup" aria-label="Filter by first letter">
      <button
        type="button"
        className={selected === '' ? 'letterBarOption active' : 'letterBarOption'}
        role="radio"
        aria-checked={selected === ''}
        disabled={disabled}
        onClick={() => onChange('')}
      >
        All
      </button>
      {alphabetLetters.map((letter) => (
        <button
          key={letter}
          type="button"
          className={selected === letter ? 'letterBarOption active' : 'letterBarOption'}
          role="radio"
          aria-checked={selected === letter}
          disabled={disabled}
          onClick={() => onChange(letter)}
        >
          {letter}
        </button>
      ))}
    </div>
  );
}

function RowRangeBar({ enabled, total, limit, offset, loading, onChange }) {
  if (enabled === false || total <= limit) return null;

  const pageCount = Math.ceil(total / limit);
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <div className="rowRangeBar" aria-label="Jump by 100-row group">
      {Array.from({ length: pageCount }, (_, index) => {
        const pageNumber = index + 1;
        const rangeStart = index * limit + 1;
        const rangeEnd = Math.min((index + 1) * limit, total);

        return (
          <button
            key={pageNumber}
            type="button"
            className={currentPage === pageNumber ? 'rowRangeOption active' : 'rowRangeOption'}
            disabled={loading}
            aria-current={currentPage === pageNumber ? 'page' : undefined}
            title={String(rangeStart) + '-' + String(rangeEnd)}
            onClick={() => onChange(index * limit)}
          >
            {pageNumber}
          </button>
        );
      })}
    </div>
  );
}

function SegmentedInput({ value, onChange, options, className = '' }) {
  return (
    <div className={`segmentedInput ${className}`.trim()} role="radiogroup">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? 'segmentedOption active' : 'segmentedOption'}
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const navItems = [
  { page: 'home', path: '/', label: 'Home' },
  { page: 'monsters', path: '/monsters', label: 'Monsters' },
  { page: 'npcs', path: '/npcs', label: 'NPCs' },
  { page: 'spells', path: '/spells', label: 'Spells' },
  { page: 'feats', path: '/feats', label: 'Feats' },
  { page: 'equipment', path: '/equipment', label: 'Equipment' }
];

const ArtContext = createContext({
  artEnabled: true,
  artCanUpload: false,
  showArtUnlock: false,
  adminEnabled: false,
  unlockArt: async () => false,
  unlockAdmin: async () => false
});

function useArt() {
  return useContext(ArtContext);
}

function ArtProvider({ children }) {
  const [enableArtByEnv, setEnableArtByEnv] = useState(null);
  const [unlocked, setUnlocked] = useState(false);
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [artUpload, setArtUpload] = useState(false);

  useEffect(() => {
    let cancelled = false;

    fetchApi('/api/config')
      .then((res) => {
        if (!res.ok) throw new Error('Could not load config.');
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setEnableArtByEnv(Boolean(data.enableArt));
        setUnlocked(Boolean(data.artUnlocked));
        setAdminUnlocked(Boolean(data.adminUnlocked));
        setArtUpload(Boolean(data.artUpload));
      })
      .catch(() => {
        if (!cancelled) setEnableArtByEnv(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const unlockArt = useCallback(async (password) => {
    const res = await fetchApi('/api/art/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });

    if (!res.ok) {
      throw new Error(await readApiError(res));
    }

    setUnlocked(true);
    if (enableArtByEnv === false) setArtUpload(true);
    window.dispatchEvent(new Event('pf2-art-unlocked'));
    return true;
  }, [enableArtByEnv]);

  const unlockAdmin = useCallback(async (password) => {
    const res = await fetchApi('/api/admin/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });

    if (!res.ok) {
      throw new Error(await readApiError(res));
    }

    window.location.reload();
    return true;
  }, []);

  const value = useMemo(() => ({
    artEnabled: enableArtByEnv === true || unlocked,
    artCanUpload: artUpload,
    showArtUnlock: enableArtByEnv === false,
    adminEnabled: adminUnlocked,
    unlockArt,
    unlockAdmin
  }), [enableArtByEnv, unlocked, adminUnlocked, artUpload, unlockArt, unlockAdmin]);

  return <ArtContext.Provider value={value}>{children}</ArtContext.Provider>;
}

function SettingsMenu() {
  const { showArtUnlock, artEnabled, unlockArt, adminEnabled, unlockAdmin } = useArt();
  const [open, setOpen] = useState(false);
  const [passwordTarget, setPasswordTarget] = useState(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    function handleClick(event) {
      if (!menuRef.current?.contains(event.target)) setOpen(false);
    }

    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  function openPassword(target) {
    setOpen(false);
    setPasswordTarget(target);
    setPassword('');
    setError('');
  }

  function closePassword() {
    setPasswordTarget(null);
    setPassword('');
    setError('');
  }

  async function submitPassword(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      if (passwordTarget === 'admin') {
        await unlockAdmin(password);
      } else {
        await unlockArt(password);
      }
      closePassword();
      setOpen(false);
    } catch (err) {
      setError(err.message || 'Invalid password');
    } finally {
      setSubmitting(false);
    }
  }

  const passwordTitle = passwordTarget === 'admin' ? 'Enable Admin' : 'Enable Art';
  const passwordDescription = passwordTarget === 'admin'
    ? 'Enter the admin secret to create, edit, and delete custom creatures.'
    : 'Enter the password to show preview and modal art.';

  return (
    <div className="settingsMenu" ref={menuRef}>
      <button
        type="button"
        className="layoutButton"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Settings size={16} /> Settings
      </button>

      {open && (
        <div className="settingsDropdown" role="menu">
          {showArtUnlock && (
            <button
              type="button"
              role="menuitem"
              disabled={artEnabled}
              onClick={() => openPassword('art')}
            >
              {artEnabled ? 'Art enabled' : 'Enable Art (requires password)'}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={adminEnabled}
            onClick={() => openPassword('admin')}
          >
            {adminEnabled ? 'Admin enabled' : 'Enable Admin (requires password)'}
          </button>
          {adminEnabled && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); setReviewOpen(true); }}>
              Review uploaded art
            </button>
          )}
        </div>
      )}

      {passwordTarget && (
        <div className="modal-backdrop settingsPasswordBackdrop" onClick={closePassword}>
          <form className="settingsPasswordModal" onClick={(e) => e.stopPropagation()} onSubmit={submitPassword}>
            <h2>{passwordTitle}</h2>
            <p>{passwordDescription}</p>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
            />
            {error && <p className="error">{error}</p>}
            <div className="actions">
              <button type="submit" className="primary" disabled={submitting || !password}>Enable</button>
              <button type="button" onClick={closePassword}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {reviewOpen && <ArtReviewPanel onClose={() => setReviewOpen(false)} />}
    </div>
  );
}

function NavBar({ currentPage, onNavigate, className = '' }) {
  return (
    <div className={`topbarActions ${className}`.trim()}>
      <nav className="navBar" aria-label="Primary">
        {navItems.map(item => (
          <button
            key={item.page}
            className={`layoutButton${item.page === currentPage ? ' navActive' : ''}`}
            onClick={() => onNavigate(item.path)}
            disabled={item.page === currentPage}
            aria-current={item.page === currentPage ? 'page' : undefined}
          >
            {item.label}
          </button>
        ))}
      </nav>
      <SettingsMenu />
    </div>
  );
}

function getEquipmentCard2Id() {
  const match = window.location.pathname.match(/^\/equipment\/(-?\d+)\/card2$/i);
  if (!match) return null;
  const equipmentId = Number(match[1]);
  return Number.isInteger(equipmentId) && equipmentId !== 0 ? equipmentId : null;
}

function getEquipmentPermalinkId() {
  const match = window.location.pathname.match(/^\/equipment\/(-?\d+)$/i);
  if (!match) return null;
  const equipmentId = Number(match[1]);
  return Number.isInteger(equipmentId) && equipmentId !== 0 ? equipmentId : null;
}

function getMonsterPermalinkId() {
  const match = window.location.pathname.match(/^\/monsters\/(-?\d+)$/i);
  if (!match) return null;
  const monsterId = Number(match[1]);
  return Number.isInteger(monsterId) && monsterId !== 0 ? monsterId : null;
}

function getFeatCard2Id() {
  const match = window.location.pathname.match(/^\/feats\/(-?\d+)\/card2$/i);
  if (!match) return null;
  const featId = Number(match[1]);
  return Number.isInteger(featId) && featId !== 0 ? featId : null;
}

function getSpellCard2Id() {
  const match = window.location.pathname.match(/^\/spells\/(-?\d+)\/card2$/i);
  if (!match) return null;
  const spellId = Number(match[1]);
  return Number.isInteger(spellId) && spellId !== 0 ? spellId : null;
}

function getMonsterCard2Id() {
  const match = window.location.pathname.match(/^\/monsters\/(-?\d+)\/card2$/i);
  if (!match) return null;
  const monsterId = Number(match[1]);
  return Number.isInteger(monsterId) && monsterId !== 0 ? monsterId : null;
}

function getMonsterCardId() {
  const match = window.location.pathname.match(/^\/monsters\/(-?\d+)\/card$/i);
  if (!match) return null;
  const monsterId = Number(match[1]);
  return Number.isInteger(monsterId) && monsterId !== 0 ? monsterId : null;
}

const defaultMonsterCardOptions = {
  mode: 'full',
  style: 'dark',
  html: false
};

const monsterCardModes = [
  { value: 'full', label: 'Full' },
  { value: 'image', label: 'Image' },
  { value: 'statblock', label: 'Stat block' },
  { value: 'description', label: 'Description' },
  { value: 'experimental', label: 'Front/back' }
];

const monsterCardStyles = [
  { value: 'dark', label: 'Dark' },
  { value: 'plain', label: 'Plain' },
  { value: 'light', label: 'Light' }
];

function monsterPermalink(monsterId, origin = window.location.origin) {
  return `${origin}/monsters/${monsterId}`;
}

function monsterCardLink(monsterId, options = {}, origin = window.location.origin) {
  const params = new URLSearchParams();
  if (options.mode && options.mode !== defaultMonsterCardOptions.mode) params.set('mode', options.mode);
  if (options.style && options.style !== defaultMonsterCardOptions.style) params.set('style', options.style);
  if (options.html) params.set('html', '1');
  const query = params.toString();
  return `${origin}/monsters/${monsterId}/card${query ? `?${query}` : ''}`;
}

function monsterStatCardLink(monsterId, origin = window.location.origin) {
  return `${origin}/monsters/${monsterId}/card2`;
}

function equipmentStatCardLink(equipmentId, origin = window.location.origin) {
  return `${origin}/equipment/${equipmentId}/card2`;
}

function featStatCardLink(featId, origin = window.location.origin) {
  return `${origin}/feats/${featId}/card2`;
}

function spellStatCardLink(spellId, origin = window.location.origin) {
  return `${origin}/spells/${spellId}/card2`;
}

const CARD2_PAD = 28;

function sizeCard2Popup(cardWidth, cardHeight) {
  if (!window.opener || window.opener.closed) return;
  const width = Number(cardWidth);
  const height = Number(cardHeight);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  const chromeX = Math.max(0, window.outerWidth - window.innerWidth);
  const chromeY = Math.max(0, window.outerHeight - window.innerHeight);
  window.resizeTo(
    Math.ceil(width + CARD2_PAD * 2 + chromeX),
    Math.ceil(height + CARD2_PAD * 2 + chromeY)
  );
}

function getCurrentPage() {
  const path = window.location.pathname.toLowerCase();
  if (getEquipmentCard2Id() != null) return 'equipment-card2';
  if (getFeatCard2Id() != null) return 'feat-card2';
  if (getSpellCard2Id() != null) return 'spell-card2';
  if (getMonsterCard2Id() != null) return 'monster-card2';
  if (getMonsterCardId() != null) return 'monster-card';
  if (getMonsterPermalinkId() != null) return 'monster';
  if (getEquipmentPermalinkId() != null) return 'equipment-item';
  if (path === '/equipment') return 'equipment';
  if (path === '/feats') return 'feats';
  if (path === '/spells') return 'spells';
  if (path === '/monsters') return 'monsters';
  if (path === '/npcs') return 'npcs';
  if (path === '/updates') return 'updates';
  if (path === '/api-docs') return 'api-docs';
  return 'home';
}

function App() {
  return (
    <ArtProvider>
      <AppRoutes />
    </ArtProvider>
  );
}

function AppRoutes() {
  const [page, setPage] = useState(getCurrentPage);

  useEffect(() => {
    function handlePopState() {
      setPage(getCurrentPage());
    }

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  function navigate(path) {
    window.history.pushState(null, '', path);
    setPage(getCurrentPage());
  }

  if (page === 'equipment-card2') {
    return <EquipmentCard2Page equipmentId={getEquipmentCard2Id()} />;
  }

  if (page === 'feat-card2') {
    return <RulesStatCardPage recordId={getFeatCard2Id()} apiPath="/api/feats" buildCard={buildPf2FeatStatCardSvg} buildAon={buildAonFeatHtml} missingLabel="Feat not found" />;
  }

  if (page === 'spell-card2') {
    return <RulesStatCardPage recordId={getSpellCard2Id()} apiPath="/api/spells" buildCard={buildPf2SpellStatCardSvg} buildAon={buildAonSpellHtml} missingLabel="Spell not found" />;
  }

  if (page === 'monster-card2') {
    return <MonsterCard2Page monsterId={getMonsterCard2Id()} />;
  }

  if (page === 'monster-card') {
    return <MonsterCardPage monsterId={getMonsterCardId()} onNavigate={navigate} />;
  }

  if (page === 'monster') {
    return <MonsterDirectPage monsterId={getMonsterPermalinkId()} onNavigate={navigate} />;
  }

  if (page === 'monsters') {
    return <MonsterSearchPage onNavigate={navigate} />;
  }

  if (page === 'npcs') {
    return <NpcSearchPage onNavigate={navigate} />;
  }

  if (page === 'spells') {
    return <SpellsPage onNavigate={navigate} />;
  }

  if (page === 'feats') {
    return <FeatsPage onNavigate={navigate} />;
  }

  if (page === 'equipment-item') {
    return <EquipmentDirectPage equipmentId={getEquipmentPermalinkId()} onNavigate={navigate} />;
  }

  if (page === 'equipment') {
    return <EquipmentPage onNavigate={navigate} />;
  }

  if (page === 'updates') {
    return <UpdatesPage onNavigate={navigate} />;
  }

  if (page === 'api-docs') {
    return <ApiPage onNavigate={navigate} />;
  }

  return <HomePage onNavigate={navigate} />;
}

function HomePage({ onNavigate }) {
  return (
    <div className="app homePage">
      <header className="homeTopbar">
        <SettingsMenu />
      </header>
      <main className="homeShell">
        <div>
          <h1>PF2 Search</h1>
          <p>Choose a library to explore.</p>
        </div>

        <div className="homeActions">
          <button className="homeButton primary" onClick={() => onNavigate('/monsters')}>
            <Search size={22} /> Monsters
          </button>
          <button className="homeButton" onClick={() => onNavigate('/npcs')}>
            <UserRound size={22} /> NPCs
          </button>
          <button className="homeButton" onClick={() => onNavigate('/spells')}>
            <BookOpen size={22} /> Spells
          </button>
          <button className="homeButton" onClick={() => onNavigate('/feats')}>
            <Award size={22} /> Feats
          </button>
          <button className="homeButton" onClick={() => onNavigate('/equipment')}>
            <Package size={22} /> Equipment
          </button>
        </div>

        <div className="homeSecondaryActions">
          <button className="homeUpdatesButton" onClick={() => onNavigate('/updates')}>
            Updates
          </button>
          <button className="homeUpdatesButton" onClick={() => onNavigate('/api-docs')}>
            API
          </button>
        </div>
      </main>
    </div>
  );
}

function UpdatesPage({ onNavigate }) {
  const [webEntries, setWebEntries] = useState([]);
  const [utilitiesEntries, setUtilitiesEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    fetch('/updates.json')
      .then((response) => {
        if (!response.ok) throw new Error('Could not load updates log.');
        return response.json();
      })
      .then((data) => {
        if (cancelled) return;

        const legacyEntries = Array.isArray(data.entries) ? data.entries : [];
        setWebEntries(Array.isArray(data.web?.entries) ? data.web.entries : legacyEntries);
        setUtilitiesEntries(Array.isArray(data.utilities?.entries) ? data.utilities.entries : []);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const groupedWebEntries = useMemo(() => groupUpdateEntries(webEntries), [webEntries]);
  const groupedUtilitiesEntries = useMemo(
    () => groupUpdateEntries(utilitiesEntries),
    [utilitiesEntries]
  );

  return (
    <div className="app updatesPage">
      <header className="updatesTopbar">
        <button className="updatesHomeButton" onClick={() => onNavigate('/')}>Home</button>
        <SettingsMenu />
      </header>

      <main className="updatesShell">
        <div className="updatesIntro">
          <h1>Updates</h1>
          <p>Development logs for PF2 Search and Pathfinder Utilities.</p>
        </div>

        {loading && <p className="updatesStatus">Loading updates…</p>}
        {error && <p className="updatesStatus updatesError">{error}</p>}

        {!loading && !error && (
          <div className="updatesSplit">
            <UpdatesLogPanel
              title="PF2 Search (Web)"
              description={webUpdatesDescription}
              groupedEntries={groupedWebEntries}
              emptyMessage="No web updates recorded yet."
            />
            <UpdatesLogPanel
              title="Pathfinder Utilities"
              description={utilitiesUpdatesDescription}
              groupedEntries={groupedUtilitiesEntries}
              emptyMessage="No utilities updates recorded yet."
            />
          </div>
        )}
      </main>
    </div>
  );
}

const API_DOC_SOURCES = [
  {
    id: 'md',
    label: 'API.md',
    description: 'Endpoint guide with curl examples',
    path: '/schemas/API.md',
    format: 'markdown'
  },
  {
    id: 'yaml',
    label: 'openapi.yaml',
    description: 'OpenAPI 3.0 specification',
    path: '/schemas/openapi.yaml',
    format: 'yaml'
  },
  {
    id: 'swagger',
    label: 'Try it',
    description: 'Interactive Swagger UI explorer',
    path: '/schemas/openapi.yaml',
    format: 'swagger'
  },
  ...imageLibraryEntries.map((image) => ({
    id: image.id,
    label: image.label,
    description: image.description,
    path: image.path,
    alt: image.alt,
    format: 'image'
  }))
];

function ApiPage({ onNavigate }) {
  const [selectedId, setSelectedId] = useState('md');
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const selected = API_DOC_SOURCES.find((source) => source.id === selectedId) || API_DOC_SOURCES[0];

  useEffect(() => {
    if (selected.format === 'swagger' || selected.format === 'image') {
      setLoading(false);
      setError('');
      setContent('');
      return undefined;
    }

    let cancelled = false;

    setLoading(true);
    setError('');

    fetch(selected.path)
      .then((response) => {
        if (!response.ok) throw new Error(`Could not load ${selected.label}.`);
        return response.text();
      })
      .then((text) => {
        if (!cancelled) setContent(text);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selected.path, selected.label, selected.format]);

  return (
    <div className="app apiPage">
      <header className="apiTopbar">
        <button className="apiHomeButton" onClick={() => onNavigate('/')}>Home</button>
        <SettingsMenu />
      </header>

      <main className="apiShell">
        <div className="apiIntro">
          <h1>API</h1>
          <p>REST API documentation for PF2 Search.</p>
        </div>

        <div className="apiSplit">
          <aside className="apiMaster">
            <h2>Documents</h2>
            <ul className="apiMasterList">
              {API_DOC_SOURCES.map((source) => (
                <li key={source.id}>
                  <button
                    type="button"
                    className={`apiMasterButton${source.id === selectedId ? ' apiMasterActive' : ''}`}
                    onClick={() => setSelectedId(source.id)}
                    aria-current={source.id === selectedId ? 'true' : undefined}
                  >
                    <span className="apiMasterLabel">{source.label}</span>
                    <span className="apiMasterDescription">{source.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <section className="apiDetail" aria-label={selected.label}>
            <header className="apiDetailHeader">
              <h2>{selected.label}</h2>
            </header>

            {loading && selected.format !== 'swagger' && selected.format !== 'image' && (
              <p className="apiStatus">Loading document…</p>
            )}
            {error && <p className="apiStatus apiError">{error}</p>}

            {!loading && !error && selected.format === 'markdown' && (
              <MarkdownViewer rawMD={content} className="apiMarkdownViewer" />
            )}

            {!loading && !error && selected.format === 'yaml' && (
              <YamlViewer content={content} className="apiYamlViewer" />
            )}

            {selected.format === 'swagger' && (
              <ApiSwaggerViewer className="apiSwaggerViewer" />
            )}

            {selected.format === 'image' && (
              <ApiImageViewer
                src={selected.path}
                alt={selected.alt || selected.label}
                className="apiImageViewer"
              />
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

function YamlViewer({ content, className = '' }) {
  return (
    <pre className={`yamlViewer ${className}`.trim()}>
      <code>{content}</code>
    </pre>
  );
}

function withRuntimeSwaggerServer(specText) {
  const origin = window.location.origin;
  const serverBlock = [
    'servers:',
    `  - url: ${origin}`,
    '    description: Current API host'
  ].join('\n');

  if (/^servers:\r?\n(?:[ \t].*(?:\r?\n|$))+/m.test(specText)) {
    return specText.replace(/^servers:\r?\n(?:[ \t].*(?:\r?\n|$))+/m, `${serverBlock}\n\n`);
  }

  return specText.replace(/^security:/m, `${serverBlock}\n\nsecurity:`);
}

function ApiSwaggerViewer({ className = '' }) {
  const [specUrl, setSpecUrl] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';

    fetch('/schemas/openapi.yaml')
      .then((response) => {
        if (!response.ok) throw new Error('Could not load openapi.yaml.');
        return response.text();
      })
      .then((text) => {
        if (cancelled) return;
        const runtimeSpec = withRuntimeSwaggerServer(text);
        objectUrl = URL.createObjectURL(new Blob([runtimeSpec], { type: 'application/yaml' }));
        setSpecUrl(objectUrl);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || String(err));
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  const requestInterceptor = useCallback((request) => {
    if (request.url?.startsWith('http://localhost:3333/')) {
      request.url = request.url.replace('http://localhost:3333', window.location.origin);
    }
    return request;
  }, []);

  if (error) return <p className="apiStatus apiError">{error}</p>;
  if (!specUrl) return <p className="apiStatus">Loading Swagger...</p>;

  return (
    <div className={className}>
      <SwaggerUI
        url={specUrl}
        docExpansion="list"
        defaultModelsExpandDepth={-1}
        requestInterceptor={requestInterceptor}
        tryItOutEnabled
      />
    </div>
  );
}

function ApiImageViewer({ src, alt, className = '' }) {
  return (
    <div className={className}>
      <img src={src} alt={alt} />
    </div>
  );
}

function groupUpdateEntries(entries) {
  const groups = new Map();

  for (const entry of entries) {
    if (!groups.has(entry.date)) groups.set(entry.date, []);
    groups.get(entry.date).push(entry.comment);
  }

  return [...groups.entries()].sort(([leftDate], [rightDate]) => rightDate.localeCompare(leftDate));
}

function formatUpdateDate(date) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

function UpdatesLogPanel({ title, description = [], groupedEntries, emptyMessage }) {
  return (
    <section className="updatesPane">
      <div className="updatesPaneHeader">
        <h2>{title}</h2>
        <div className="updatesPaneDescription">
          {description.map((paragraph) => (
            <p key={paragraph.slice(0, 48)}>{paragraph}</p>
          ))}
        </div>
      </div>

      {groupedEntries.length === 0 ? (
        <p className="updatesStatus">{emptyMessage}</p>
      ) : (
        <div className="updatesLog">
          {groupedEntries.map(([date, comments]) => (
            <section className="updatesDay" key={date}>
              <h3>{formatUpdateDate(date)}</h3>
              <ul>
                {comments.map((comment) => (
                  <li key={`${date}-${comment}`}>{comment}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

function SpellsPage({ onNavigate }) {
  const [filters, setFilters] = useState(emptySpellFilters);
  const [lookups, setLookups] = useState({ rarity: [], sourceBook: [], tradition: [], trait: [] });
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [sortBy, setSortBy] = useState('Name');
  const [sortDir, setSortDir] = useState('asc');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [selectedSpell, setSelectedSpell] = useState(null);
  const searchRef = useRef(null);
  const { menu, openRowMenu, closeRowMenu } = useRowActionMenu();

  const limit = useMemo(() => Math.min(Math.max(Number(filters.limit || 100), 1), 500), [filters.limit]);

  function setFilter(key, value) {
    setFilters(prev => ({ ...prev, [key]: value }));
  }

  async function fetchLookups() {
    const res = await fetchApi('/api/spell-lookups');
    if (!res.ok) throw new Error(await readApiError(res));
    setLookups(await res.json());
  }

  async function search(newOffset = 0, nextFilters = filters) {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery(nextFilters, newOffset, sortBy, sortDir);
      const res = await fetchApi(`/api/spells?${qs}`);
      if (!res.ok) throw new Error(await readApiError(res));
      const data = await res.json();
      setRows(data.rows || []);
      setTotal(data.total || 0);
      setOffset(data.offset || 0);
      setSelected((data.rows || [])[0] || null);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  }

  searchRef.current = search;

  useEffect(() => {
    fetchLookups().catch(err => setError(err.message || String(err)));
  }, []);

  useEffect(() => {
    function handleEnterSearch(event) {
      if (event.key !== 'Enter') return;

      event.preventDefault();
      searchRef.current?.(0);
    }

    document.addEventListener('keydown', handleEnterSearch);
    return () => document.removeEventListener('keydown', handleEnterSearch);
  }, []);

  useEffect(() => {
    search(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortBy, sortDir]);

  function reset() {
    setFilters(emptySpellFilters);
    setOffset(0);
    setRows([]);
    setTotal(0);
    setSelected(null);
    search(0, emptySpellFilters);
  }

  function setNameStartsWith(letter) {
    const nextFilters = { ...filters, nameStartsWith: letter };
    setFilters(nextFilters);
    search(0, nextFilters);
  }

  function changeSort(col) {
    if (sortBy === col) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  }

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + limit, total);

  const detailSeq = useRef(0);

  const openSpellDetail = useCallback((row) => {
    const seq = ++detailSeq.current;
    setSelected(row);
    setError('');
    loadHeavyDetail(row, 'SpellId', '/api/spells')
      .then((detail) => {
        if (detailSeq.current === seq) setSelectedSpell(detail);
      })
      .catch((err) => {
        if (detailSeq.current === seq) setError(err.message || String(err));
      });
  }, []);

  const handleModalRowChange = useCallback((row) => {
    openSpellDetail(row);
  }, [openSpellDetail]);

  const handleGridRowChange = useCallback((row) => {
    setSelected(row);
  }, []);

  const goPrevPage = useCallback(() => {
    searchRef.current?.(Math.max(0, offset - limit));
  }, [offset, limit]);

  const goNextPage = useCallback(() => {
    searchRef.current?.(offset + limit);
  }, [offset, limit]);

  useModalRowNavigation({
    rows,
    activeRecord: selectedSpell,
    idField: 'SpellId',
    onChange: handleModalRowChange
  });

  useGridRowNavigation({
    rows,
    selected,
    idField: 'SpellId',
    onChange: handleGridRowChange,
    enabled: !selectedSpell
  });

  useGridPageNavigation({
    offset,
    limit,
    total,
    loading,
    onPrevPage: goPrevPage,
    onNextPage: goNextPage,
    enabled: !selectedSpell
  });

  return (
    <>
    <div className="app">
      <header className="topbar">
        <div>
          <h1>PF2 Spell Search</h1>
          <p>Search normalized spell data from `pf2.Spell` and related tables.</p>
        </div>
        <NavBar currentPage="spells" onNavigate={onNavigate} />
      </header>

      <main className="split splitRight">
        <aside className="searchPanel">
          <div className="panelTitle"><BookOpen size={18} /> Spell Fields</div>

          <div className="fieldGrid">
            <Field label="Name"><TextInput value={filters.name} onChange={v => setFilter('name', v)} placeholder="heal, fireball..." /></Field>
            <Field label="Text"><TextInput value={filters.text} onChange={v => setFilter('text', v)} placeholder="damage, aura..." /></Field>

            <Field label="Rank min"><TextInput value={filters.rankMin} onChange={v => setFilter('rankMin', v)} /></Field>
            <Field label="Rank max"><TextInput value={filters.rankMax} onChange={v => setFilter('rankMax', v)} /></Field>

            <Field label="Type"><TextInput value={filters.spellType} onChange={v => setFilter('spellType', v)} placeholder="Spell, Cantrip..." /></Field>
            <Field label="Actions"><TextInput value={filters.actions} onChange={v => setFilter('actions', v)} placeholder="1, 2, reaction..." /></Field>

            <Field label="Rarity"><SelectInput value={filters.rarity} onChange={v => setFilter('rarity', v)} options={lookups.rarity} /></Field>
            <Field label="Tradition"><SelectInput value={filters.tradition} onChange={v => setFilter('tradition', v)} options={lookups.tradition} /></Field>
            <Field label="Trait"><SelectInput value={filters.trait} onChange={v => setFilter('trait', v)} options={lookups.trait} /></Field>
            <Field label="Source"><TextInput value={filters.sourceBook} onChange={v => setFilter('sourceBook', v)} placeholder="Player Core" /></Field>

            <Field label="Defense"><TextInput value={filters.defense} onChange={v => setFilter('defense', v)} /></Field>
            <Field label="Duration"><TextInput value={filters.duration} onChange={v => setFilter('duration', v)} /></Field>
            <Field label="Limit"><TextInput value={filters.limit} onChange={v => setFilter('limit', v)} /></Field>
          </div>

          <div className="actions">
            <button className="primary" onClick={() => search(0)} disabled={loading}><Search size={16} /> Search</button>
            <button onClick={reset} disabled={loading}><RotateCcw size={16} /> Reset</button>
          </div>

          {selected && <SpellDetailCard spell={selected} />}
        </aside>

        <section className="resultsPanel">
          <div className="resultsHeader">
            <div>
              <strong>{loading ? 'Loading...' : `${pageStart}-${pageEnd} of ${total}`}</strong>
              {error && <span className="error"> {error}</span>}
            </div>
            <AlphabetBar value={filters.nameStartsWith} onChange={setNameStartsWith} disabled={loading} />
            <RowRangeBar
              enabled={Boolean(filters.nameStartsWith)}
              total={total}
              limit={limit}
              offset={offset}
              loading={loading}
              onChange={search}
            />
            <div className="pager">
              <button disabled={loading || offset === 0} onClick={() => search(Math.max(0, offset - limit))}>Prev</button>
              <button disabled={loading || offset + limit >= total} onClick={() => search(offset + limit)}>Next</button>
            </div>
          </div>

          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  {spellColumns.map(([key, label]) => (
                    <th key={key} onClick={() => changeSort(key)}>
                      {label}
                      {sortBy === key ? (sortDir === 'asc' ? ' ^' : ' v') : ''}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {rows.map(row => (
                  <tr
                    key={row.SpellId}
                    data-row-id={row.SpellId}
                    onClick={() => setSelected(row)}
                    onDoubleClick={() => openSpellDetail(row)}
                    onContextMenu={(event) => {
                      setSelected(row);
                      openRowMenu(event, { id: row.SpellId, link: row.AonUrl, idLabel: 'get SpellID' });
                    }}
                    className={selected?.SpellId === row.SpellId ? 'selected' : ''}
                    title="Double-click to open full spell details"
                  >
                    {spellColumns.map(([key]) => (
                      <td key={key} title={row[key] ?? ''}>
                        {String(row[key] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}

                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={spellColumns.length} className="empty">
                      No results.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>

    {selectedSpell && (
      <SpellModal
        spell={selectedSpell}
        onClose={() => setSelectedSpell(null)}
      />
    )}
    <RowActionMenu menu={menu} onClose={closeRowMenu} />
  </>
  );
}

function FeatsPage({ onNavigate }) {
  const [filters, setFilters] = useState(emptyFeatFilters);
  const [lookups, setLookups] = useState({ rarity: [], sourceBook: [], trait: [] });
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [sortBy, setSortBy] = useState('Name');
  const [sortDir, setSortDir] = useState('asc');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [selectedFeat, setSelectedFeat] = useState(null);
  const searchRef = useRef(null);
  const { menu, openRowMenu, closeRowMenu } = useRowActionMenu();

  const limit = useMemo(() => Math.min(Math.max(Number(filters.limit || 100), 1), 500), [filters.limit]);

  function setFilter(key, value) {
    setFilters(prev => ({ ...prev, [key]: value }));
  }

  async function fetchLookups() {
    const res = await fetchApi('/api/feat-lookups');
    if (!res.ok) throw new Error(await readApiError(res));
    setLookups(await res.json());
  }

  async function search(newOffset = 0, nextFilters = filters) {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery(nextFilters, newOffset, sortBy, sortDir);
      const res = await fetchApi(`/api/feats?${qs}`);
      if (!res.ok) throw new Error(await readApiError(res));
      const data = await res.json();
      setRows(data.rows || []);
      setTotal(data.total || 0);
      setOffset(data.offset || 0);
      setSelected((data.rows || [])[0] || null);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  }

  searchRef.current = search;

  useEffect(() => {
    fetchLookups().catch(err => setError(err.message || String(err)));
  }, []);

  useEffect(() => {
    function handleEnterSearch(event) {
      if (event.key !== 'Enter') return;

      event.preventDefault();
      searchRef.current?.(0);
    }

    document.addEventListener('keydown', handleEnterSearch);
    return () => document.removeEventListener('keydown', handleEnterSearch);
  }, []);

  useEffect(() => {
    search(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortBy, sortDir]);

  function reset() {
    setFilters(emptyFeatFilters);
    setOffset(0);
    setRows([]);
    setTotal(0);
    setSelected(null);
    search(0, emptyFeatFilters);
  }

  function setNameStartsWith(letter) {
    const nextFilters = { ...filters, nameStartsWith: letter };
    setFilters(nextFilters);
    search(0, nextFilters);
  }

  function changeSort(col) {
    if (sortBy === col) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  }

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + limit, total);

  const detailSeq = useRef(0);

  const openFeatDetail = useCallback((row) => {
    const seq = ++detailSeq.current;
    setSelected(row);
    setError('');
    loadHeavyDetail(row, 'FeatId', '/api/feats')
      .then((detail) => {
        if (detailSeq.current === seq) setSelectedFeat(detail);
      })
      .catch((err) => {
        if (detailSeq.current === seq) setError(err.message || String(err));
      });
  }, []);

  const handleModalRowChange = useCallback((row) => {
    openFeatDetail(row);
  }, [openFeatDetail]);

  const handleGridRowChange = useCallback((row) => {
    setSelected(row);
  }, []);

  const goPrevPage = useCallback(() => {
    searchRef.current?.(Math.max(0, offset - limit));
  }, [offset, limit]);

  const goNextPage = useCallback(() => {
    searchRef.current?.(offset + limit);
  }, [offset, limit]);

  useModalRowNavigation({
    rows,
    activeRecord: selectedFeat,
    idField: 'FeatId',
    onChange: handleModalRowChange
  });

  useGridRowNavigation({
    rows,
    selected,
    idField: 'FeatId',
    onChange: handleGridRowChange,
    enabled: !selectedFeat
  });

  useGridPageNavigation({
    offset,
    limit,
    total,
    loading,
    onPrevPage: goPrevPage,
    onNextPage: goNextPage,
    enabled: !selectedFeat
  });

  return (
    <>
    <div className="app">
      <header className="topbar">
        <div>
          <h1>PF2 Feat Search</h1>
          <p>Search normalized feat data from `pf2.Feat` and related tables.</p>
        </div>
        <NavBar currentPage="feats" onNavigate={onNavigate} />
      </header>

      <main className="split splitRight">
        <aside className="searchPanel">
          <div className="panelTitle"><Award size={18} /> Feat Fields</div>

          <div className="fieldGrid">
            <Field label="Name"><TextInput value={filters.name} onChange={v => setFilter('name', v)} placeholder="power attack..." /></Field>
            <Field label="Text"><TextInput value={filters.text} onChange={v => setFilter('text', v)} placeholder="stance, shield..." /></Field>

            <Field label="Level min"><TextInput value={filters.levelMin} onChange={v => setFilter('levelMin', v)} /></Field>
            <Field label="Level max"><TextInput value={filters.levelMax} onChange={v => setFilter('levelMax', v)} /></Field>

            <Field label="Type"><TextInput value={filters.featType} onChange={v => setFilter('featType', v)} placeholder="Class, Skill..." /></Field>
            <Field label="PFS"><TextInput value={filters.pfs} onChange={v => setFilter('pfs', v)} placeholder="Standard, Limited..." /></Field>

            <Field label="Rarity"><SelectInput value={filters.rarity} onChange={v => setFilter('rarity', v)} options={lookups.rarity} /></Field>
            <Field label="Trait"><SelectInput value={filters.trait} onChange={v => setFilter('trait', v)} options={lookups.trait} /></Field>
            <Field label="Source"><TextInput value={filters.sourceBook} onChange={v => setFilter('sourceBook', v)} placeholder="Player Core" /></Field>
            <Field label="Std ancestry"><BoolSelect value={filters.isStandardAncestryFeat} onChange={v => setFilter('isStandardAncestryFeat', v)} /></Field>
            <Field label="Limit"><TextInput value={filters.limit} onChange={v => setFilter('limit', v)} /></Field>
          </div>

          <div className="actions">
            <button className="primary" onClick={() => search(0)} disabled={loading}><Search size={16} /> Search</button>
            <button onClick={reset} disabled={loading}><RotateCcw size={16} /> Reset</button>
          </div>

          {selected && <FeatDetailCard feat={selected} />}
        </aside>

        <section className="resultsPanel">
          <div className="resultsHeader">
            <div>
              <strong>{loading ? 'Loading...' : `${pageStart}-${pageEnd} of ${total}`}</strong>
              {error && <span className="error"> {error}</span>}
            </div>
            <AlphabetBar value={filters.nameStartsWith} onChange={setNameStartsWith} disabled={loading} />
            <RowRangeBar
              enabled={Boolean(filters.nameStartsWith)}
              total={total}
              limit={limit}
              offset={offset}
              loading={loading}
              onChange={search}
            />
            <div className="pager">
              <button disabled={loading || offset === 0} onClick={() => search(Math.max(0, offset - limit))}>Prev</button>
              <button disabled={loading || offset + limit >= total} onClick={() => search(offset + limit)}>Next</button>
            </div>
          </div>

          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  {featColumns.map(([key, label]) => (
                    <th key={key} onClick={() => changeSort(key)}>
                      {label}
                      {sortBy === key ? (sortDir === 'asc' ? ' ^' : ' v') : ''}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {rows.map(row => (
                  <tr
                    key={row.FeatId}
                    data-row-id={row.FeatId}
                    onClick={() => setSelected(row)}
                    onDoubleClick={() => openFeatDetail(row)}
                    onContextMenu={(event) => {
                      setSelected(row);
                      openRowMenu(event, { id: row.FeatId, link: row.AonUrl, idLabel: 'get FeatID' });
                    }}
                    className={selected?.FeatId === row.FeatId ? 'selected' : ''}
                    title="Double-click to open full feat details"
                  >
                    {featColumns.map(([key]) => (
                      <td key={key} title={row[key] ?? ''}>
                        {key === 'IsStandardAncestryFeat'
                          ? (row[key] ? 'Yes' : 'No')
                          : String(row[key] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}

                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={featColumns.length} className="empty">
                      No results.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>

    {selectedFeat && (
      <FeatModal
        feat={selectedFeat}
        onClose={() => setSelectedFeat(null)}
      />
    )}
    <RowActionMenu menu={menu} onClose={closeRowMenu} />
  </>
  );
}

const emptyUserEquipmentForm = {
  name: '',
  level: '',
  rarity: '',
  category: '',
  price: '',
  bulk: '',
  usage: '',
  traits: '',
  description: ''
};

function AddUserEquipmentModal({ lookups, onClose, onCreated }) {
  const [form, setForm] = useState(emptyUserEquipmentForm);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function setField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      const res = await fetchApi('/api/user-equipment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (!res.ok) throw new Error(await readApiError(res));
      onCreated(await res.json());
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="userMonsterModal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="userMonsterModalHeader">
          <div>
            <h2>Add custom item</h2>
            <p>Content type: user generated</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="userMonsterGrid">
          <Field label="Name"><TextInput value={form.name} onChange={v => setField('name', v)} placeholder="Item name" /></Field>
          <Field label="Level"><TextInput value={form.level} onChange={v => setField('level', v)} /></Field>
          <Field label="Rarity"><SelectInput value={form.rarity} onChange={v => setField('rarity', v)} options={lookups.rarity || []} /></Field>
          <Field label="Category"><TextInput value={form.category} onChange={v => setField('category', v)} placeholder="Weapon, Armor, Item..." /></Field>
          <Field label="Price"><TextInput value={form.price} onChange={v => setField('price', v)} placeholder="10 gp" /></Field>
          <Field label="Bulk"><TextInput value={form.bulk} onChange={v => setField('bulk', v)} placeholder="L, 1..." /></Field>
          <Field label="Usage"><TextInput value={form.usage} onChange={v => setField('usage', v)} placeholder="held in 1 hand" /></Field>
          <Field label="Traits"><TextInput value={form.traits} onChange={v => setField('traits', v)} placeholder="magical, fire" /></Field>
        </div>

        <div className="userMonsterWideFields">
          <Field label="Description"><TextAreaInput value={form.description} onChange={v => setField('description', v)} rows={7} /></Field>
        </div>

        {error && <p className="error">{error}</p>}

        <div className="actions userMonsterActions">
          <button type="submit" className="primary" disabled={submitting || !form.name.trim()}><Plus size={16} /> Add item</button>
          <button type="button" onClick={onClose} disabled={submitting}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

function EquipmentPage({ onNavigate }) {
  const { adminEnabled } = useArt();
  const [filters, setFilters] = useState(emptyEquipmentFilters);
  const [isAddUserEquipmentOpen, setIsAddUserEquipmentOpen] = useState(false);
  const [lookups, setLookups] = useState({ rarity: [], sourceBook: [], trait: [] });
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [sortBy, setSortBy] = useState('Name');
  const [sortDir, setSortDir] = useState('asc');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [selectedEquipment, setSelectedEquipment] = useState(null);
  const searchRef = useRef(null);
  const { menu, openRowMenu, closeRowMenu } = useRowActionMenu();

  const limit = useMemo(() => Math.min(Math.max(Number(filters.limit || 100), 1), 500), [filters.limit]);

  function setFilter(key, value) {
    setFilters(prev => ({ ...prev, [key]: value }));
  }

  async function fetchLookups() {
    const res = await fetchApi('/api/equipment-lookups');
    if (!res.ok) throw new Error(await readApiError(res));
    setLookups(await res.json());
  }

  async function search(newOffset = 0, nextFilters = filters) {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery(nextFilters, newOffset, sortBy, sortDir);
      const res = await fetchApi(`/api/equipment?${qs}`);
      if (!res.ok) throw new Error(await readApiError(res));
      const data = await res.json();
      setRows(data.rows || []);
      setTotal(data.total || 0);
      setOffset(data.offset || 0);
      setSelected((data.rows || [])[0] || null);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  }

  searchRef.current = search;

  useEffect(() => {
    fetchLookups().catch(err => setError(err.message || String(err)));
  }, []);

  useEffect(() => {
    function handleEnterSearch(event) {
      if (event.key !== 'Enter') return;

      event.preventDefault();
      searchRef.current?.(0);
    }

    document.addEventListener('keydown', handleEnterSearch);
    return () => document.removeEventListener('keydown', handleEnterSearch);
  }, []);

  useEffect(() => {
    search(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortBy, sortDir]);

  function reset() {
    setFilters(emptyEquipmentFilters);
    setOffset(0);
    setRows([]);
    setTotal(0);
    setSelected(null);
    search(0, emptyEquipmentFilters);
  }

  function setNameStartsWith(letter) {
    const nextFilters = { ...filters, nameStartsWith: letter };
    setFilters(nextFilters);
    search(0, nextFilters);
  }

  function changeSort(col) {
    if (sortBy === col) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  }

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + limit, total);

  const detailSeq = useRef(0);

  const openEquipmentDetail = useCallback((row) => {
    const seq = ++detailSeq.current;
    setSelected(row);
    setError('');
    loadHeavyDetail(row, 'EquipmentId', '/api/equipment')
      .then((detail) => {
        if (detailSeq.current === seq) setSelectedEquipment(detail);
      })
      .catch((err) => {
        if (detailSeq.current === seq) setError(err.message || String(err));
      });
  }, []);

  const handleModalRowChange = useCallback((row) => {
    openEquipmentDetail(row);
  }, [openEquipmentDetail]);

  const handleGridRowChange = useCallback((row) => {
    setSelected(row);
  }, []);

  const goPrevPage = useCallback(() => {
    searchRef.current?.(Math.max(0, offset - limit));
  }, [offset, limit]);

  const goNextPage = useCallback(() => {
    searchRef.current?.(offset + limit);
  }, [offset, limit]);

  useModalRowNavigation({
    rows,
    activeRecord: selectedEquipment,
    idField: 'EquipmentId',
    onChange: handleModalRowChange
  });

  useGridRowNavigation({
    rows,
    selected,
    idField: 'EquipmentId',
    onChange: handleGridRowChange,
    enabled: !selectedEquipment
  });

  useGridPageNavigation({
    offset,
    limit,
    total,
    loading,
    onPrevPage: goPrevPage,
    onNextPage: goNextPage,
    enabled: !selectedEquipment
  });

  return (
    <>
    <div className="app">
      <header className="topbar">
        <div>
          <h1>PF2 Equipment Search</h1>
          <p>Search normalized equipment data from `pf2.Equipment` and related tables.</p>
        </div>
        <NavBar currentPage="equipment" onNavigate={onNavigate} />
      </header>

      <main className="split splitRight">
        <aside className="searchPanel">
          <div className="panelTitle"><Package size={18} /> Equipment Fields</div>

          <div className="fieldGrid">
            <Field label="Name"><TextInput value={filters.name} onChange={v => setFilter('name', v)} placeholder="longsword, potion..." /></Field>
            <Field label="Text"><TextInput value={filters.text} onChange={v => setFilter('text', v)} placeholder="healing, fire..." /></Field>

            <Field label="Level min"><TextInput value={filters.levelMin} onChange={v => setFilter('levelMin', v)} /></Field>
            <Field label="Level max"><TextInput value={filters.levelMax} onChange={v => setFilter('levelMax', v)} /></Field>

            <Field label="Type"><TextInput value={filters.equipmentType} onChange={v => setFilter('equipmentType', v)} placeholder="Item, Weapon..." /></Field>
            <Field label="Search category"><TextInput value={filters.searchCategory} onChange={v => setFilter('searchCategory', v)} /></Field>
            <Field label="Category"><TextInput value={filters.itemCategory} onChange={v => setFilter('itemCategory', v)} /></Field>
            <Field label="Subcategory"><TextInput value={filters.itemSubcategory} onChange={v => setFilter('itemSubcategory', v)} /></Field>

            <Field label="Rarity"><SelectInput value={filters.rarity} onChange={v => setFilter('rarity', v)} options={lookups.rarity} /></Field>
            <Field label="Trait"><SelectInput value={filters.trait} onChange={v => setFilter('trait', v)} options={lookups.trait} /></Field>
            <Field label="Source"><TextInput value={filters.sourceBook} onChange={v => setFilter('sourceBook', v)} placeholder="Player Core" /></Field>
            <Field label="My equipment">
              <SegmentedInput
                value={filters.contentType}
                onChange={v => setFilter('contentType', v)}
                options={[
                  { value: '', label: 'Include' },
                  { value: 'user generated', label: 'Only mine' },
                  { value: 'canon', label: 'Canon only' }
                ]}
              />
            </Field>
            <Field label="PFS"><TextInput value={filters.pfs} onChange={v => setFilter('pfs', v)} /></Field>

            <Field label="Price text"><TextInput value={filters.price} onChange={v => setFilter('price', v)} /></Field>
            <Field label="Bulk"><TextInput value={filters.bulk} onChange={v => setFilter('bulk', v)} /></Field>
            <Field label="Price min cp"><TextInput value={filters.priceMin} onChange={v => setFilter('priceMin', v)} /></Field>
            <Field label="Price max cp"><TextInput value={filters.priceMax} onChange={v => setFilter('priceMax', v)} /></Field>

            <Field label="Weapon category"><TextInput value={filters.weaponCategory} onChange={v => setFilter('weaponCategory', v)} /></Field>
            <Field label="Weapon group"><TextInput value={filters.weaponGroup} onChange={v => setFilter('weaponGroup', v)} /></Field>
            <Field label="Weapon type"><TextInput value={filters.weaponType} onChange={v => setFilter('weaponType', v)} /></Field>
            <Field label="Damage type"><TextInput value={filters.damageType} onChange={v => setFilter('damageType', v)} /></Field>
            <Field label="Armor category"><TextInput value={filters.armorCategory} onChange={v => setFilter('armorCategory', v)} /></Field>
            <Field label="Limit"><TextInput value={filters.limit} onChange={v => setFilter('limit', v)} /></Field>
          </div>

          <div className="actions">
            <button className="primary" onClick={() => search(0)} disabled={loading}><Search size={16} /> Search</button>
            <button onClick={reset} disabled={loading}><RotateCcw size={16} /> Reset</button>
            {adminEnabled && (
              <button type="button" onClick={() => setIsAddUserEquipmentOpen(true)} disabled={loading}>
                <Plus size={16} /> Add custom item
              </button>
            )}
          </div>

          {selected && <EquipmentDetailCard item={selected} />}
        </aside>

        <section className="resultsPanel">
          <div className="resultsHeader">
            <div>
              <strong>{loading ? 'Loading...' : `${pageStart}-${pageEnd} of ${total}`}</strong>
              {error && <span className="error"> {error}</span>}
            </div>
            <AlphabetBar value={filters.nameStartsWith} onChange={setNameStartsWith} disabled={loading} />
            <RowRangeBar
              enabled={Boolean(filters.nameStartsWith)}
              total={total}
              limit={limit}
              offset={offset}
              loading={loading}
              onChange={search}
            />
            <div className="pager">
              <button disabled={loading || offset === 0} onClick={() => search(Math.max(0, offset - limit))}>Prev</button>
              <button disabled={loading || offset + limit >= total} onClick={() => search(offset + limit)}>Next</button>
            </div>
          </div>

          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>Art</th>
                  {equipmentColumns.map(([key, label]) => (
                    <th key={key} onClick={() => changeSort(key)}>
                      {label}
                      {sortBy === key ? (sortDir === 'asc' ? ' ^' : ' v') : ''}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {rows.map(row => (
                  <tr
                    key={row.EquipmentId}
                    data-row-id={row.EquipmentId}
                    onClick={() => setSelected(row)}
                    onDoubleClick={() => openEquipmentDetail(row)}
                    onContextMenu={(event) => {
                      setSelected(row);
                      openRowMenu(event, { id: row.EquipmentId, link: row.AonUrl, idLabel: 'get EquipID' });
                    }}
                    className={selected?.EquipmentId === row.EquipmentId ? 'selected' : ''}
                    title="Double-click to open full equipment details"
                  >
                    <td className="artCell">
                      <MonsterArtThumbnail imageUrl={row.ImageUrl} alt={row.Name || ''} />
                    </td>
                    {equipmentColumns.map(([key]) => (
                      <td key={key} title={row[key] ?? ''}>
                        {String(row[key] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}

                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={equipmentColumns.length + 1} className="empty">
                      No results.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>

    {selectedEquipment && (
      <EquipmentModal
        item={selectedEquipment}
        onClose={() => setSelectedEquipment(null)}
        onArtUploaded={(imageUrl) => {
          setSelectedEquipment((prev) => (prev ? { ...prev, ImageUrl: imageUrl } : prev));
          setRows((prev) => prev.map((row) => (
            row.EquipmentId === selectedEquipment.EquipmentId ? { ...row, ImageUrl: imageUrl } : row
          )));
          setSelected((prev) => (
            prev?.EquipmentId === selectedEquipment.EquipmentId ? { ...prev, ImageUrl: imageUrl } : prev
          ));
        }}
      />
    )}
    {adminEnabled && isAddUserEquipmentOpen && (
      <AddUserEquipmentModal
        lookups={lookups}
        onClose={() => setIsAddUserEquipmentOpen(false)}
        onCreated={(item) => {
          setIsAddUserEquipmentOpen(false);
          if (filters.contentType === 'canon') return;
          const row = {
            ...item,
            EquipmentType: item.EquipmentType || item.ItemCategory || '',
            Summary: item.Summary || item.Description || ''
          };
          setRows((prev) => [row, ...prev.filter((existing) => existing.EquipmentId !== row.EquipmentId)]);
          setTotal((prev) => prev + 1);
          setSelected(row);
        }}
      />
    )}
    <RowActionMenu menu={menu} onClose={closeRowMenu} />
  </>
  );
}

const emptyUserMonsterForm = {
  name: '',
  level: '',
  rarity: '',
  size: '',
  alignment: '',
  family: '',
  sourceBook: '',
  gameSystem: 'PF2',
  isUnique: false,
  hp: '',
  ac: '',
  fortitude: '',
  reflex: '',
  will: '',
  perception: '',
  speed: '',
  senses: '',
  languages: '',
  skills: '',
  rawMD: '',
  imageDataUrl: ''
};

function TextAreaInput({ value, onChange, placeholder, rows = 4 }) {
  return <textarea value={value} rows={rows} placeholder={placeholder || ''} onChange={e => onChange(e.target.value)} />;
}

function getMonsterImageUrl(monster, variant = 'thumb') {
  if (!monster?.ImageUrl) return '';
  const isUser = monster.SourceType === 'my monsters' || monster.ContentType === 'user generated';
  const localThumb = /\/image\/thumb(?:\?|$)/.test(monster.ImageUrl);
  if ((isUser || localThumb) && variant === 'full') {
    return monster.ImageUrl.replace('/image/thumb', '/image');
  }
  return monster.ImageUrl;
}

function isUserGeneratedMonster(monster) {
  return monster?.SourceType === 'my monsters' || monster?.ContentType === 'user generated';
}

function isUserGeneratedEquipment(item) {
  if (item?.ContentType === 'user generated') return true;
  const id = Number(item?.EquipmentId);
  return Number.isInteger(id) && id < 0;
}

function getUserMonsterId(monster) {
  const id = Number(monster?.UserMonsterId);
  if (Number.isInteger(id) && id > 0) return id;
  const monsterId = Number(monster?.MonsterId);
  if (Number.isInteger(monsterId) && monsterId < 0) return Math.abs(monsterId);
  return null;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

// Server accepts 5 MB / 4096px. Base64 in JSON is ~4/3 the file, and Express
// rejects the body (HTML 413) before that check. Shrink first so the upload fits.
const ART_UPLOAD_MAX_EDGE = 2048;
const ART_UPLOAD_MAX_DATA_URL = 6 * 1024 * 1024;

function canvasToDataUrl(canvas, type, quality) {
  const url = canvas.toDataURL(type, quality);
  return url.startsWith(`data:${type}`) ? url : '';
}

async function fileToArtDataUrl(file) {
  const bitmap = await createImageBitmap(file);
  try {
    let width = bitmap.width;
    let height = bitmap.height;
    let dataUrl = '';
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const scale = Math.min(1, ART_UPLOAD_MAX_EDGE / Math.max(width, height));
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not prepare the image.');
      ctx.drawImage(bitmap, 0, 0, w, h);
      for (const quality of [0.9, 0.8, 0.68, 0.55]) {
        dataUrl = canvasToDataUrl(canvas, 'image/webp', quality)
          || canvasToDataUrl(canvas, 'image/jpeg', quality);
        if (dataUrl && dataUrl.length <= ART_UPLOAD_MAX_DATA_URL) return dataUrl;
      }
      width = Math.round(w * 0.7);
      height = Math.round(h * 0.7);
    }
    throw new Error('Image is still too large after resizing. Use a smaller file.');
  } finally {
    bitmap.close?.();
  }
}

function cacheBustImageUrl(url) {
  if (!url) return '';
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}t=${Date.now()}`;
}

function AddUserMonsterModal({ lookups, onClose, onCreated }) {
  const [form, setForm] = useState(emptyUserMonsterForm);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function setField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function readImage(file) {
    if (!file) {
      setField('imageDataUrl', '');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => setField('imageDataUrl', String(reader.result || ''));
    reader.onerror = () => setError('Could not read image file.');
    reader.readAsDataURL(file);
  }

  async function submit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      const payload = {
        ...form,
        isUnique: Boolean(form.isUnique),
        isNpc: false
      };
      const res = await fetchApi('/api/user-monsters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(await readApiError(res));
      const created = await res.json();
      onCreated(created);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="userMonsterModal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="userMonsterModalHeader">
          <div>
            <h2>Add User Monster</h2>
            <p>Content type: user generated</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="userMonsterGrid">
          <Field label="Name"><TextInput value={form.name} onChange={v => setField('name', v)} placeholder="Creature name" /></Field>
          <Field label="Level"><TextInput value={form.level} onChange={v => setField('level', v)} /></Field>
          <Field label="Rarity"><SelectInput value={form.rarity} onChange={v => setField('rarity', v)} options={lookups.rarity} /></Field>
          <Field label="Size"><SelectInput value={form.size} onChange={v => setField('size', v)} options={lookups.size} /></Field>
          <Field label="Alignment"><SelectInput value={form.alignment} onChange={v => setField('alignment', v)} options={lookups.alignment} /></Field>
          <Field label="Family"><TextInput value={form.family} onChange={v => setField('family', v)} /></Field>
          <Field label="Source"><TextInput value={form.sourceBook} onChange={v => setField('sourceBook', v)} placeholder="My Monsters" /></Field>
          <Field label="Game"><SegmentedInput value={form.gameSystem} onChange={v => setField('gameSystem', v)} options={[{ value: 'PF2', label: 'PF2' }, { value: 'SF2', label: 'SF2' }]} /></Field>
          <Field label="HP"><TextInput value={form.hp} onChange={v => setField('hp', v)} /></Field>
          <Field label="AC"><TextInput value={form.ac} onChange={v => setField('ac', v)} /></Field>
          <Field label="Fort"><TextInput value={form.fortitude} onChange={v => setField('fortitude', v)} /></Field>
          <Field label="Ref"><TextInput value={form.reflex} onChange={v => setField('reflex', v)} /></Field>
          <Field label="Will"><TextInput value={form.will} onChange={v => setField('will', v)} /></Field>
          <Field label="Perception"><TextInput value={form.perception} onChange={v => setField('perception', v)} /></Field>
          <Field label="Speed"><TextInput value={form.speed} onChange={v => setField('speed', v)} /></Field>
          <label className="field checkboxField"><span>Unique</span><input type="checkbox" checked={form.isUnique} onChange={e => setField('isUnique', e.target.checked)} /></label>
        </div>

        <div className="userMonsterWideFields">
          <Field label="Senses"><TextInput value={form.senses} onChange={v => setField('senses', v)} /></Field>
          <Field label="Languages"><TextInput value={form.languages} onChange={v => setField('languages', v)} /></Field>
          <Field label="Skills"><TextInput value={form.skills} onChange={v => setField('skills', v)} /></Field>
          <Field label="Description / Raw MD"><TextAreaInput value={form.rawMD} onChange={v => setField('rawMD', v)} placeholder="# Creature Name" rows={7} /></Field>
          <label className="field imageUploadField">
            <span>Image</span>
            <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={e => readImage(e.target.files?.[0])} />
            {form.imageDataUrl && <img src={form.imageDataUrl} alt="Preview" />}
          </label>
        </div>

        {error && <p className="error">{error}</p>}

        <div className="actions userMonsterActions">
          <button type="submit" className="primary" disabled={submitting || !form.name}><Plus size={16} /> Add Monster</button>
          <button type="button" onClick={onClose} disabled={submitting}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

function CreatureSearchPage({
  onNavigate,
  currentPage,
  apiPath,
  title,
  subtitle,
  detailTitle = 'Double-click to open full details',
  allowUserAdd = false
}) {
  const { adminEnabled } = useArt();
  const initialSearch = useRef(readCreatureSearchState());
  const [filters, setFilters] = useState(initialSearch.current.filters);
  const [lookups, setLookups] = useState({ rarity: [], size: [], alignment: [], family: [], sourceBook: [] });
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(initialSearch.current.offset);
  const [sortBy, setSortBy] = useState(initialSearch.current.sortBy);
  const [sortDir, setSortDir] = useState(initialSearch.current.sortDir);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [selectedMonster, setSelectedMonster] = useState(null);
  const [isAddUserMonsterOpen, setIsAddUserMonsterOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState(null);
  // Grid layout toggle (right/below) — disabled for now
  // const [layout, setLayout] = useState('right');
  const searchRef = useRef(null);
  const appliedSortKey = useRef(null);
  const artQueryRef = useRef({ filters: emptyFilters, offset: 0, sortBy: 'Name', sortDir: 'asc' });

  const closeRowMenu = useCallback(() => setRowMenu(null), []);

  artQueryRef.current = { filters, offset, sortBy, sortDir };

  useEffect(() => {
    function handleArtUnlocked() {
      const query = artQueryRef.current;

      (async () => {
        try {
          const qs = buildQuery(query.filters, query.offset, query.sortBy, query.sortDir);
          const res = await fetchApi(`/api/${apiPath}?${qs}`);
          if (!res.ok) throw new Error(await readApiError(res));
          const data = await res.json();
          const nextRows = data.rows || [];
          const table = document.querySelector('.resultsPanel .tableWrap');
          const scrollTop = table?.scrollTop ?? 0;
          setRows(nextRows);
          setTotal(data.total || 0);
          setSelected((prev) => nextRows.find((row) => row.MonsterId === prev?.MonsterId) || prev);
          setSelectedMonster((prev) => nextRows.find((row) => row.MonsterId === prev?.MonsterId) || prev);
          requestAnimationFrame(() => {
            const nextTable = document.querySelector('.resultsPanel .tableWrap');
            if (nextTable) nextTable.scrollTop = scrollTop;
          });
        } catch (err) {
          setError(err.message || String(err));
        }
      })();
    }

    window.addEventListener('pf2-art-unlocked', handleArtUnlocked);
    return () => window.removeEventListener('pf2-art-unlocked', handleArtUnlocked);
  }, [apiPath]);

  const limit = useMemo(() => Math.min(Math.max(Number(filters.limit || 100), 1), 500), [filters.limit]);

  function setFilter(key, value) {
    setFilters(prev => ({ ...prev, [key]: value }));
  }

  async function fetchLookups() {
    const res = await fetchApi('/api/lookups');
    if (!res.ok) throw new Error(await readApiError(res));
    setLookups(await res.json());
  }

  async function search(newOffset = 0, nextFilters = filters) {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery(nextFilters, newOffset, sortBy, sortDir);
      const res = await fetchApi(`/api/${apiPath}?${qs}`);
      if (!res.ok) throw new Error(await readApiError(res));
      const data = await res.json();
      setRows(data.rows || []);
      setTotal(data.total || 0);
      setOffset(data.offset || 0);
      setSelected((data.rows || [])[0] || null);
      syncCreatureSearchUrl(nextFilters, data.offset || 0, sortBy, sortDir);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  }

  searchRef.current = search;

  useEffect(() => {
    fetchLookups().catch(err => setError(err.message || String(err)));
  }, []);

  useEffect(() => {
    function handleEnterSearch(event) {
      if (event.key !== 'Enter') return;

      event.preventDefault();
      searchRef.current?.(0);
    }

    document.addEventListener('keydown', handleEnterSearch);
    return () => document.removeEventListener('keydown', handleEnterSearch);
  }, []);

  useEffect(() => {
    const key = `${sortBy}:${sortDir}`;
    if (appliedSortKey.current === key) return;
    const isFirst = appliedSortKey.current === null;
    appliedSortKey.current = key;
    search(isFirst ? initialSearch.current.offset : 0, isFirst ? initialSearch.current.filters : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortBy, sortDir]);

  function reset() {
    setFilters(emptyFilters);
    setOffset(0);
    setRows([]);
    setTotal(0);
    setSelected(null);
    search(0, emptyFilters);
  }

  function setNameStartsWith(letter) {
    const nextFilters = { ...filters, nameStartsWith: letter };
    setFilters(nextFilters);
    search(0, nextFilters);
  }

  function changeSort(col) {
    if (sortBy === col) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  }

  function openMonsterRowMenu(event, row) {
    event.preventDefault();
    setSelected(row);
    setRowMenu({
      x: event.clientX,
      y: event.clientY,
      monsterId: row.MonsterId,
      userMonsterId: row.UserMonsterId,
      name: row.Name
    });
  }

  async function copyMonsterId() {
    if (rowMenu?.monsterId == null) return;
    try {
      await copyTextToClipboard(rowMenu.monsterId);
    } catch (err) {
      setError(err.message || 'Could not copy monster ID.');
    } finally {
      closeRowMenu();
    }
  }

  async function copyMonsterLink() {
    if (rowMenu?.monsterId == null) return;
    const url = monsterPermalink(rowMenu.monsterId);
    try {
      await copyTextToClipboard(url);
      window.open(url, `monster-${rowMenu.monsterId}`, 'popup=yes,width=1200,height=900');
    } catch (err) {
      setError(err.message || 'Could not copy monster link.');
    } finally {
      closeRowMenu();
    }
  }

  async function copyMonsterCardLink() {
    if (rowMenu?.monsterId == null) return;
    const url = monsterCardLink(rowMenu.monsterId);
    try {
      await copyTextToClipboard(url);
      window.open(url, `monster-card-${rowMenu.monsterId}`, 'popup=yes,width=920,height=900');
    } catch (err) {
      setError(err.message || 'Could not copy monster card link.');
    } finally {
      closeRowMenu();
    }
  }

  async function renameUserMonster() {
    const userMonsterId = rowMenu?.userMonsterId;
    const monsterId = rowMenu?.monsterId;
    if (!userMonsterId) return;

    const currentName = rowMenu.name || '';
    const nextName = window.prompt('Rename monster', currentName);
    if (nextName === null) {
      closeRowMenu();
      return;
    }

    const name = nextName.trim();
    if (!name || name === currentName) {
      closeRowMenu();
      return;
    }

    try {
      const res = await fetchApi(`/api/user-monsters/${userMonsterId}/name`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (!res.ok) throw new Error(await readApiError(res));

      setRows((prev) => prev.map((row) => (
        row.UserMonsterId === userMonsterId ? { ...row, Name: name } : row
      )));
      setSelected((prev) => (prev?.MonsterId === monsterId ? { ...prev, Name: name } : prev));
      setSelectedMonster((prev) => (prev?.MonsterId === monsterId ? { ...prev, Name: name } : prev));
    } catch (err) {
      setError(err.message || 'Could not rename custom monster.');
    } finally {
      closeRowMenu();
    }
  }

  async function deleteUserMonster() {
    const userMonsterId = rowMenu?.userMonsterId;
    const monsterId = rowMenu?.monsterId;
    if (!userMonsterId) return;

    const ok = window.confirm(`Delete ${rowMenu.name || 'this custom monster'}?`);
    if (!ok) {
      closeRowMenu();
      return;
    }

    try {
      const res = await fetchApi(`/api/user-monsters/${userMonsterId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await readApiError(res));

      setRows((prev) => prev.filter((row) => row.UserMonsterId !== userMonsterId));
      setTotal((prev) => Math.max(0, prev - 1));
      setSelected((prev) => (prev?.MonsterId === monsterId ? null : prev));
      setSelectedMonster((prev) => (prev?.MonsterId === monsterId ? null : prev));
    } catch (err) {
      setError(err.message || 'Could not delete custom monster.');
    } finally {
      closeRowMenu();
    }
  }
  function handleUserMonsterCreated(monster) {
    setIsAddUserMonsterOpen(false);
    search(0);
    setSelected(monster);
    setSelectedMonster(monster);
  }

  function handleArtUploaded(monster, imageUrl, slots = {}) {
    const next = {
      ...monster,
      ImageUrl: imageUrl,
      ImageUrlOpaque: slots.ImageUrlOpaque ?? monster.ImageUrlOpaque ?? null,
      ImageUrlTransparent: slots.ImageUrlTransparent ?? monster.ImageUrlTransparent ?? null
    };
    setSelectedMonster(next);
    setSelected((prev) => (prev?.MonsterId === monster.MonsterId ? next : prev));
    setRows((prev) => prev.map((row) => (row.MonsterId === monster.MonsterId ? { ...row, ImageUrl: imageUrl } : row)));
  }
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + limit, total);

  const detailSeq = useRef(0);

  const openMonsterDetail = useCallback((row) => {
    const seq = ++detailSeq.current;
    setSelected(row);
    setError('');
    fetchRecord(`/api/monsters/${row.MonsterId}`)
      .then((detail) => {
        if (detailSeq.current === seq) setSelectedMonster(detail);
      })
      .catch((err) => {
        if (detailSeq.current === seq) setError(err.message || String(err));
      });
  }, []);

  const handleModalRowChange = useCallback((row) => {
    openMonsterDetail(row);
  }, [openMonsterDetail]);

  const handleGridRowChange = useCallback((row) => {
    setSelected(row);
  }, []);

  const goPrevPage = useCallback(() => {
    searchRef.current?.(Math.max(0, offset - limit));
  }, [offset, limit]);

  const goNextPage = useCallback(() => {
    searchRef.current?.(offset + limit);
  }, [offset, limit]);

  useModalRowNavigation({
    rows,
    activeRecord: selectedMonster,
    idField: 'MonsterId',
    onChange: handleModalRowChange
  });

  useGridRowNavigation({
    rows,
    selected,
    idField: 'MonsterId',
    onChange: handleGridRowChange,
    enabled: !selectedMonster
  });

  useGridPageNavigation({
    offset,
    limit,
    total,
    loading,
    onPrevPage: goPrevPage,
    onNextPage: goNextPage,
    enabled: !selectedMonster
  });

  return (
    <>
    <div className="app">
      <header className="topbar">
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        <NavBar currentPage={currentPage} onNavigate={onNavigate} />
      </header>

      <main className="split splitRight">
        {/* was: layout === 'right' ? 'split splitRight' : 'split splitBelow' */}
        <aside className="searchPanel">
          <div className="panelTitle"><Search size={18} /> Search Fields</div>

          <div className="fieldGrid">
            <Field label="Name"><TextInput value={filters.name} onChange={v => setFilter('name', v)} placeholder="dragon, goblin..." /></Field>
            <Field label="Text"><TextInput value={filters.text} onChange={v => setFilter('text', v)} placeholder="breath, grab..." /></Field>

            <Field label="Level min"><TextInput value={filters.levelMin} onChange={v => setFilter('levelMin', v)} /></Field>
            <Field label="Level max"><TextInput value={filters.levelMax} onChange={v => setFilter('levelMax', v)} /></Field>

            <Field label="Rarity"><SelectInput value={filters.rarity} onChange={v => setFilter('rarity', v)} options={lookups.rarity} /></Field>
            <Field label="Size"><SelectInput value={filters.size} onChange={v => setFilter('size', v)} options={lookups.size} /></Field>
            <Field label="Alignment"><SelectInput value={filters.alignment} onChange={v => setFilter('alignment', v)} options={lookups.alignment} /></Field>

            <Field label="Family"><TextInput value={filters.family} onChange={v => setFilter('family', v)} placeholder="dragon, serpentfolk..." /></Field>
            <Field label="Source"><TextInput value={filters.sourceBook} onChange={v => setFilter('sourceBook', v)} placeholder="Monster Core" /></Field>
            <Field label="My monsters">
              <SegmentedInput
                value={filters.contentType}
                onChange={v => setFilter('contentType', v)}
                options={[
                  { value: '', label: 'Include' },
                  { value: 'user generated', label: 'Only mine' },
                  { value: 'canon', label: 'Canon only' }
                ]}
              />
            </Field>
            <Field label="Game">
              <SegmentedInput
                value={filters.gameSystem}
                onChange={v => setFilter('gameSystem', v)}
                options={[
                  { value: 'PF2', label: 'PF2' },
                  { value: 'SF2', label: 'SF2' }
                ]}
              />
            </Field>

            <Field label="Languages"><TextInput value={filters.languages} onChange={v => setFilter('languages', v)} /></Field>
            <Field label="Skills"><TextInput value={filters.skills} onChange={v => setFilter('skills', v)} /></Field>
            <Field label="Senses"><TextInput value={filters.senses} onChange={v => setFilter('senses', v)} /></Field>
            <Field label="Speed"><TextInput value={filters.speed} onChange={v => setFilter('speed', v)} /></Field>

            <Field label="HP min"><TextInput value={filters.hpMin} onChange={v => setFilter('hpMin', v)} /></Field>
            <Field label="HP max"><TextInput value={filters.hpMax} onChange={v => setFilter('hpMax', v)} /></Field>
            <Field label="AC min"><TextInput value={filters.acMin} onChange={v => setFilter('acMin', v)} /></Field>
            <Field label="AC max"><TextInput value={filters.acMax} onChange={v => setFilter('acMax', v)} /></Field>

            <Field label="Unique"><BoolSelect value={filters.isUnique} onChange={v => setFilter('isUnique', v)} /></Field>
            <Field label="Limit"><TextInput value={filters.limit} onChange={v => setFilter('limit', v)} /></Field>
            <Field label="Missing art">
              <input
                type="checkbox"
                checked={filters.missingArt === '1'}
                onChange={e => setFilter('missingArt', e.target.checked ? '1' : '')}
              />
            </Field>
          </div>

          <div className="actions">
            <button className="primary" onClick={() => search(0)} disabled={loading}><Search size={16} /> Search</button>
            <button onClick={reset} disabled={loading}><RotateCcw size={16} /> Reset</button>
            {allowUserAdd && adminEnabled && (
              <button type="button" onClick={() => setIsAddUserMonsterOpen(true)} disabled={loading}>
                <Plus size={16} /> Add user monster
              </button>
            )}
          </div>

          {selected && <DetailCard monster={selected} />}
        </aside>

        <section className="resultsPanel">
          <div className="resultsHeader">
            <div>
              <strong>{loading ? 'Loading...' : `${pageStart}-${pageEnd} of ${total}`}</strong>
              {error && <span className="error"> {error}</span>}
            </div>
            <AlphabetBar value={filters.nameStartsWith} onChange={setNameStartsWith} disabled={loading} />
            <RowRangeBar
              enabled={Boolean(filters.nameStartsWith)}
              total={total}
              limit={limit}
              offset={offset}
              loading={loading}
              onChange={search}
            />
            <div className="pager">
              <button disabled={loading || offset === 0} onClick={() => search(Math.max(0, offset - limit))}>Prev</button>
              <button disabled={loading || offset + limit >= total} onClick={() => search(offset + limit)}>Next</button>
            </div>
          </div>

          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>Art</th>
                  {columns.map(([key, label]) => (
                    <th key={key} onClick={() => changeSort(key)}>
                      {label}
                      {sortBy === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {rows.map(row => (
                  <tr
                    key={row.MonsterId}
                    data-row-id={row.MonsterId}
                    onClick={() => setSelected(row)}
                    onDoubleClick={() => openMonsterDetail(row)}
                    onContextMenu={(event) => openMonsterRowMenu(event, row)}
                    className={selected?.MonsterId === row.MonsterId ? 'selected' : ''}
                    title={detailTitle}
                  >
                    <td className="artCell">
                      <MonsterArtThumbnail imageUrl={row.ImageUrl} alt={row.Name || ''} />
                    </td>

                    {columns.map(([key]) => (
                      <td key={key} title={row[key] ?? ''}>
                        {String(row[key] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}

                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={columns.length + 1} className="empty">
                      No results.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>

    {rowMenu && (
      <RowContextMenu
        x={rowMenu.x}
        y={rowMenu.y}
        onClose={closeRowMenu}
        items={[
          { label: 'Get Link', onClick: copyMonsterLink },
          { label: 'Get Card Link', onClick: copyMonsterCardLink },
          { label: 'get monsterID', onClick: copyMonsterId },
          ...(adminEnabled && rowMenu.userMonsterId ? [
            { label: 'Rename', onClick: renameUserMonster },
            { label: 'delete', onClick: deleteUserMonster }
          ] : [])
        ]}
      />
    )}

    {allowUserAdd && adminEnabled && isAddUserMonsterOpen && (
      <AddUserMonsterModal
        lookups={lookups}
        onClose={() => setIsAddUserMonsterOpen(false)}
        onCreated={handleUserMonsterCreated}
      />
    )}

    {selectedMonster && (
      <MonsterModal
        monster={selectedMonster}
        onClose={() => setSelectedMonster(null)}
        onArtUploaded={handleArtUploaded}
      />
    )}
  </>
  );
}

function MonsterDirectPage({ monsterId, onNavigate }) {
  const [monster, setMonster] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');
      try {
        const res = await fetchApi(`/api/monsters/${monsterId}`);
        if (res.status === 404) throw new Error('Monster not found');
        if (!res.ok) throw new Error(await readApiError(res));
        const data = await res.json();
        if (!cancelled) setMonster(data);
      } catch (err) {
        if (!cancelled) {
          setMonster(null);
          setError(err.message || String(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [monsterId]);

  function handleClose() {
    if (window.opener && !window.opener.closed) {
      window.close();
      return;
    }
    onNavigate('/monsters');
  }

  return (
    <div className="app monsterDirectPage">
      <header className="topbar">
        <div>
          <h1>{monster?.Name || 'Monster'}</h1>
          <p>Direct monster view — not tied to search.</p>
        </div>
        <NavBar currentPage="monster" onNavigate={onNavigate} />
      </header>

      {loading && <p className="monsterDirectStatus">Loading...</p>}
      {error && <p className="monsterDirectStatus error">{error}</p>}

      {monster && (
        <MonsterModal
          monster={monster}
          onClose={handleClose}
          onArtUploaded={(_, imageUrl) => setMonster((prev) => (prev ? { ...prev, ImageUrl: imageUrl } : prev))}
        />
      )}
    </div>
  );
}

function parseMonsterCardOptions() {
  const params = new URLSearchParams(window.location.search);
  const mode = monsterCardModes.some((option) => option.value === params.get('mode'))
    ? params.get('mode')
    : defaultMonsterCardOptions.mode;
  const style = monsterCardStyles.some((option) => option.value === params.get('style'))
    ? params.get('style')
    : defaultMonsterCardOptions.style;

  return {
    mode,
    style,
    html: params.get('html') === '1'
  };
}

function updateMonsterCardUrl(monsterId, options) {
  window.history.replaceState(null, '', monsterCardLink(monsterId, options, window.location.origin));
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildHtmlLine(label, value) {
  const displayValue = value === null || value === undefined || value === '' ? '-' : value;
  return `<div><strong>${escapeHtml(label)}</strong> ${escapeHtml(displayValue)}</div>`;
}

const experimentalStandardRuleLabels = [
  'Source',
  'Perception',
  'Languages',
  'Skills',
  'Str',
  'Dex',
  'Con',
  'Int',
  'Wis',
  'Cha',
  'AC',
  'Fort',
  'Ref',
  'Will',
  'HP',
  'Immunities',
  'Resistances',
  'Weaknesses',
  'Speed',
  'Melee',
  'Ranged',
  'Divine Innate Spells',
  'Primal Innate Spells',
  'Occult Innate Spells',
  'Arcane Innate Spells',
  'Divine Prepared Spells',
  'Primal Prepared Spells',
  'Occult Prepared Spells',
  'Arcane Prepared Spells',
  'Divine Spontaneous Spells',
  'Primal Spontaneous Spells',
  'Occult Spontaneous Spells',
  'Arcane Spontaneous Spells',
  'Rituals'
];

function normalizeMarkdownLabel(line) {
  return line
    .replace(/^[-*]\s+/, '')
    .replace(/^\*\*/, '')
    .replace(/\*\*/g, '')
    .trim();
}

function getMarkdownRuleLabel(line) {
  const normalized = normalizeMarkdownLabel(line);
  const match = normalized.match(/^([A-Za-z][A-Za-z\s]+?)(?:\s|:|$)/);
  return match?.[1]?.trim() || '';
}

function isExperimentalStandardRuleLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed === '---' || trimmed.startsWith('#') || trimmed.startsWith('![')) return true;
  const normalized = normalizeMarkdownLabel(trimmed).toLowerCase();
  return experimentalStandardRuleLabels.some((standardLabel) => (
    normalized === standardLabel.toLowerCase() ||
    normalized.startsWith(`${standardLabel.toLowerCase()} `) ||
    normalized.startsWith(`${standardLabel.toLowerCase()}:`)
  ));
}

function splitExperimentalMonsterRules(rawMD) {
  const statBlock = extractMarkdownRemainderMonster(rawMD);
  if (!statBlock) return { standard: '', special: '' };

  const standardLines = [];
  const specialLines = [];
  let target = standardLines;

  for (const line of statBlock.split('\n')) {
    const trimmed = line.trim();
    if (isExperimentalStandardRuleLine(line)) {
      target = standardLines;
      if (trimmed && trimmed !== '---' && !trimmed.startsWith('#') && !trimmed.startsWith('![')) {
        standardLines.push(line);
      }
      continue;
    }

    target = specialLines;
    target.push(line);
  }

  return {
    standard: standardLines.join('\n').trim(),
    special: specialLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  };
}

const experimentalFrontCoreLabels = new Set([
  'source',
  'perception',
  'languages',
  'skills',
  'str',
  'dex',
  'con',
  'int',
  'wis',
  'cha',
  'ac',
  'fort',
  'ref',
  'will',
  'hp',
  'immunities',
  'resistances',
  'weaknesses',
  'speed'
]);

function getExperimentalFrontExtraMarkdown(standardMarkdown) {
  return String(standardMarkdown || '')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      const label = getMarkdownRuleLabel(trimmed).toLowerCase();
      return !experimentalFrontCoreLabels.has(label);
    })
    .join('\n')
    .trim();
}

function stripMarkdownFormatting(value) {
  return String(value || '')
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getExperimentalAbilityTitle(line) {
  const trimmed = line.trim();
  const heading = trimmed.match(/^#{2,4}\s+(.+)$/);
  if (heading) return { title: heading[1].trim(), remainder: '' };

  const boldLead = trimmed.match(/^\*\*([^*]+)\*\*\s*(.*)$/);
  if (boldLead && !isExperimentalCoreRuleLine(trimmed)) {
    const label = boldLead[1].trim().toLowerCase();
    if ([
      'requirements',
      'requirement',
      'trigger',
      'effect',
      'damage',
      'critical success',
      'success',
      'failure',
      'critical failure'
    ].includes(label)) {
      return null;
    }

    return { title: boldLead[1].trim(), remainder: boldLead[2].trim() };
  }

  return null;
}

function isExperimentalCoreRuleLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed === '---' || trimmed.startsWith('#') || trimmed.startsWith('![')) return true;
  const normalized = normalizeMarkdownLabel(trimmed).toLowerCase();
  return [...experimentalFrontCoreLabels].some((label) => (
    normalized === label ||
    normalized.startsWith(`${label} `) ||
    normalized.startsWith(`${label}:`)
  ));
}

function getExperimentalAbilities(rawMD) {
  const statBlock = extractMarkdownRemainderMonster(rawMD);
  if (!statBlock) return [];

  const abilities = [];
  let current = null;

  function pushCurrent() {
    if (!current) return;
    const body = current.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (current.title || body) abilities.push({ ...current, body });
    current = null;
  }

  for (const line of statBlock.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed && !current) continue;

    const headingMatch = trimmed.match(/^#{2,4}\s+(.+)$/);
    if (headingMatch) {
      pushCurrent();
      current = { title: headingMatch[1].trim(), lines: [] };
      continue;
    }

    const titleMatch = getExperimentalAbilityTitle(line);
    if (titleMatch) {
      pushCurrent();
      current = { title: titleMatch.title, lines: [] };
      if (titleMatch.remainder) current.lines.push(titleMatch.remainder);
      continue;
    }

    if (!current) {
      if (isExperimentalCoreRuleLine(line)) continue;
      current = { title: 'Special', lines: [] };
    }

    if (trimmed || current.lines.length) current.lines.push(line);
  }

  pushCurrent();
  return abilities.filter((ability) => ability.body || ability.title !== 'Special');
}

function compactRulesMarkdown(markdown) {
  return String(markdown || '')
    .replace(/\*\*Three Actions\*\*/gi, '**◆◆◆**')
    .replace(/\*\*Two Actions\*\*/gi, '**◆◆**')
    .replace(/\*\*(?:Single|One) Action\*\*/gi, '**◆**')
    .replace(/\*\*Reaction\*\*/gi, '**↺**')
    .replace(/\*\*Free Action\*\*/gi, '**◇**')
    .replace(/�/g, '◆')
    .trim();
}

function getExperimentalActionBadges(ability) {
  const text = stripMarkdownFormatting(`${ability.title}\n${ability.body}`).toLowerCase();
  const badges = [];

  if (/three actions?/.test(text)) badges.push({ symbol: '◆◆◆', label: 'Three actions' });
  else if (/two actions?/.test(text)) badges.push({ symbol: '◆◆', label: 'Two actions' });
  else if (/(single|one) action/.test(text)) badges.push({ symbol: '◆', label: 'One action' });

  if (/\breaction\b|reactive strike/.test(text)) badges.push({ symbol: '↺', label: 'Reaction' });
  if (/free action/.test(text)) badges.push({ symbol: '◇', label: 'Free action' });
  if (/\bmelee\b|\branged\b|\bstrike\b|damage\b/.test(text)) badges.push({ symbol: '⚔', label: 'Strike or damage' });
  if (/\btrigger\b/.test(text)) badges.push({ symbol: '!', label: 'Trigger' });

  return badges;
}

function buildMonsterCardHtml(monster, options) {
  const rawMD = getCaseInsensitiveField(monster, 'RawMD') ?? '';
  const cardMarkdown = monsterCardMarkdown(rawMD);
  const description = cardMarkdown.descriptionMD;
  const statBlock = cardMarkdown.statBlockMD;
  const experimentalRules = splitExperimentalMonsterRules(rawMD);
  const imageUrl = getMonsterImageUrl(monster, 'full');
  const showImage = options.mode === 'full' || options.mode === 'image';
  const showStats = options.mode === 'full' || options.mode === 'statblock';
  const showDescription = options.mode === 'full' || options.mode === 'description';
  const showExperimental = options.mode === 'experimental';
  const palette = options.style === 'light'
    ? { bg: '#fbf7f1', fg: '#251a14', accent: '#6f3d1d', panel: '#fffaf3', line: '#d9c7b4' }
    : options.style === 'plain'
      ? { bg: '#ffffff', fg: '#171717', accent: '#171717', panel: '#ffffff', line: '#d5d5d5' }
      : { bg: '#17120f', fg: '#f4efe8', accent: '#f5d2aa', panel: '#211815', line: '#4b3a31' };
  const imageMarkup = showImage && imageUrl
    ? `<img src="${escapeHtml(new URL(imageUrl, window.location.origin).href)}" alt="${escapeHtml(monster.Name)}" />`
    : '';
  const statsMarkup = showStats
    ? `<section class="stats">
      ${buildHtmlLine('Level', monster.Level)}
      ${buildHtmlLine('Rarity', monster.Rarity)}
      ${buildHtmlLine('Size', monster.Size)}
      ${buildHtmlLine('Alignment', monster.Alignment)}
      ${buildHtmlLine('HP', monster.HP)}
      ${buildHtmlLine('AC', monster.AC)}
      ${buildHtmlLine('Fortitude', monster.Fortitude)}
      ${buildHtmlLine('Reflex', monster.Reflex)}
      ${buildHtmlLine('Will', monster.Will)}
      ${buildHtmlLine('Perception', monster.Perception)}
      ${buildHtmlLine('Speed', monster.Speed)}
      ${buildHtmlLine('Skills', monster.Skills)}
      ${buildHtmlLine('Languages', monster.Languages)}
    </section>`
    : '';
  const descriptionMarkup = showDescription && description
    ? `<section class="description"><p>${escapeHtml(description).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br />')}</p></section>`
    : '';
  const statBlockMarkup = showStats && statBlock
    ? `<section class="rule-text"><pre>${escapeHtml(statBlock)}</pre></section>`
    : '';
  const experimentalFrontExtra = getExperimentalFrontExtraMarkdown(experimentalRules.standard);
  const experimentalMarkup = showExperimental
    ? `<section class="experimental">
        <div>
          <h2>Front</h2>
          <pre>${escapeHtml(experimentalFrontExtra || experimentalRules.standard || 'No standard lines found.')}</pre>
        </div>
        <div>
          <h2>Back</h2>
          <pre>${escapeHtml(experimentalRules.special || 'No special lines found.')}</pre>
        </div>
      </section>`
    : '';

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(monster.Name || 'Creature card')}</title>
  <style>
    body { margin: 0; padding: 24px; background: ${palette.bg}; color: ${palette.fg}; font-family: Georgia, serif; }
    .card { max-width: 780px; border: 1px solid ${palette.line}; background: ${palette.panel}; border-radius: 12px; padding: 22px; }
    h1 { margin: 0; color: ${palette.accent}; font-size: 30px; }
    .subtitle { margin: 6px 0 18px; opacity: .82; }
    img { display: block; max-width: min(100%, 320px); max-height: 360px; object-fit: contain; margin: 0 0 18px; border-radius: 8px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 14px; margin: 16px 0; }
    .description { margin-top: 16px; line-height: 1.55; }
    .rule-text { margin-top: 18px; border-top: 1px solid ${palette.line}; padding-top: 16px; }
    .rule-text pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: Georgia, serif; line-height: 1.5; }
    .experimental { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 18px; }
    .experimental > div { border: 1px solid ${palette.line}; border-radius: 10px; padding: 14px; }
    .experimental h2 { margin: 0 0 10px; color: ${palette.accent}; font-size: 18px; }
    .experimental pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: Georgia, serif; line-height: 1.5; }
    @media (max-width: 760px) { .experimental { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <article class="card">
    <h1>${escapeHtml(monster.Name)}</h1>
    <div class="subtitle">Creature ${escapeHtml(monster.Level ?? '?')} · ${escapeHtml(monster.Rarity || '-')} · ${escapeHtml(monster.Size || '-')}</div>
    ${imageMarkup}
    ${statsMarkup}
    ${statBlockMarkup}
    ${descriptionMarkup}
    ${experimentalMarkup}
  </article>
</body>
</html>`;
}

function rulesCardLayout() {
  return new URLSearchParams(window.location.search).get('layout') === 'svg' ? 'svg' : 'amba';
}

function RulesStatCardPage({ recordId, apiPath, buildCard, buildAon, missingLabel }) {
  const [svg, setSvg] = useState('');
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const layout = rulesCardLayout();
  const sheetRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';

    async function load() {
      setLoading(true);
      setError('');
      setSvg('');
      setHtml('');
      try {
        const res = await fetchApi(`${apiPath}/${recordId}`);
        if (res.status === 404) throw new Error(missingLabel);
        if (!res.ok) throw new Error(await readApiError(res));
        const record = await res.json();
        const imageUrl = String(record.ImageUrl || '').replace('/image/thumb', '/image');
        let artFile = null;
        let imageType = '';
        if (imageUrl) {
          const artRes = await fetch(imageUrl, { credentials: 'include' });
          if (artRes.ok) {
            const blob = await artRes.blob();
            if (blob.size) {
              imageType = blob.type || '';
              artFile = new File([blob], 'rules-art', { type: imageType || 'image/png' });
              objectUrl = URL.createObjectURL(blob);
            }
          }
        }
        if (cancelled) return;
        if (layout === 'svg') {
          const file = await buildCard(record, artFile);
          const markup = await file.text();
          if (cancelled) return;
          sizeCard2Popup(file.statCardWidth, file.statCardHeight);
          setSvg(markup);
        } else {
          setHtml(buildAon(record, objectUrl ? { url: objectUrl, gif: imageType === 'image/gif' } : null));
        }
      } catch (err) {
        if (!cancelled) setError(err.message || String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [recordId, apiPath, buildCard, buildAon, missingLabel, layout]);

  useLayoutEffect(() => {
    if (layout !== 'amba' || !html || !sheetRef.current) return;
    const block = sheetRef.current.querySelector('article');
    if (!block) return;
    sizeCard2Popup(block.offsetWidth, block.offsetHeight);
  }, [layout, html]);

  const svgHref = `${window.location.pathname}?layout=svg`;
  const ambaHref = window.location.pathname;

  return (
    <div className="pf2-card2-page">
      <nav className="pf2-card2-layout" aria-label="Stat block layout">
        <a href={ambaHref} aria-current={layout === 'amba' ? 'page' : undefined}>AMBA</a>
        <a href={svgHref} aria-current={layout === 'svg' ? 'page' : undefined}>SVG</a>
      </nav>
      {loading && <p className="pf2-card2-status">Loading...</p>}
      {error && <p className="pf2-card2-status">{error}</p>}
      {svg && <div className="pf2-card2-sheet" dangerouslySetInnerHTML={{ __html: svg }} />}
      {html && <div className="pf2-aon" ref={sheetRef} dangerouslySetInnerHTML={{ __html: html }} />}
    </div>
  );
}

function EquipmentCard2Page({ equipmentId }) {
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');
      setSvg('');
      try {
        const res = await fetchApi(`/api/equipment/${equipmentId}`);
        if (res.status === 404) throw new Error('Equipment not found');
        if (!res.ok) throw new Error(await readApiError(res));
        const item = await res.json();
        const imageUrl = String(item.ImageUrl || '').replace('/image/thumb', '/image');
        let artFile = null;
        if (imageUrl) {
          const artRes = await fetch(imageUrl, { credentials: 'include' });
          if (artRes.ok) {
            const blob = await artRes.blob();
            if (blob.size) artFile = new File([blob], 'item-art', { type: blob.type || 'image/png' });
          }
        }
        const file = await buildPf2EquipmentStatCardSvg(item, artFile);
        const markup = await file.text();
        if (cancelled) return;
        sizeCard2Popup(file.statCardWidth, file.statCardHeight);
        setSvg(markup);
      } catch (err) {
        if (!cancelled) setError(err.message || String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [equipmentId]);

  return (
    <div className="pf2-card2-page">
      {loading && <p className="pf2-card2-status">Loading...</p>}
      {error && <p className="pf2-card2-status">{error}</p>}
      {svg && <div className="pf2-card2-sheet" dangerouslySetInnerHTML={{ __html: svg }} />}
    </div>
  );
}

function MonsterCard2Page({ monsterId }) {
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');
      setSvg('');
      try {
        const res = await fetchApi(`/api/monsters/${monsterId}`);
        if (res.status === 404) throw new Error('Monster not found');
        if (!res.ok) throw new Error(await readApiError(res));
        const monster = await res.json();
        const imageUrl = getMonsterImageUrl(monster, 'full');
        let artFile = null;
        if (imageUrl) {
          const artRes = await fetch(imageUrl, { credentials: 'include' });
          if (artRes.ok) {
            const blob = await artRes.blob();
            if (blob.size) artFile = new File([blob], 'creature-art', { type: blob.type || 'image/png' });
          }
        }
        const file = await buildPf2StatCardSvg(monster, artFile);
        const markup = await file.text();
        if (cancelled) return;
        sizeCard2Popup(file.statCardWidth, file.statCardHeight);
        setSvg(markup);
      } catch (err) {
        if (!cancelled) setError(err.message || String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [monsterId]);

  return (
    <div className="pf2-card2-page">
      {loading && <p className="pf2-card2-status">Loading...</p>}
      {error && <p className="pf2-card2-status">{error}</p>}
      {svg && <div className="pf2-card2-sheet" dangerouslySetInnerHTML={{ __html: svg }} />}
    </div>
  );
}

function MonsterCardPage({ monsterId, onNavigate }) {
  const [monster, setMonster] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [options, setOptions] = useState(parseMonsterCardOptions);
  const [copyStatus, setCopyStatus] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');
      try {
        const res = await fetchApi(`/api/monsters/${monsterId}`);
        if (res.status === 404) throw new Error('Monster not found');
        if (!res.ok) throw new Error(await readApiError(res));
        const data = await res.json();
        if (!cancelled) setMonster(data);
      } catch (err) {
        if (!cancelled) {
          setMonster(null);
          setError(err.message || String(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [monsterId]);

  useEffect(() => {
    updateMonsterCardUrl(monsterId, options);
  }, [monsterId, options]);

  const html = useMemo(() => (
    monster ? buildMonsterCardHtml(monster, options) : ''
  ), [monster, options]);

  function setOption(key, value) {
    setCopyStatus('');
    setOptions((prev) => ({ ...prev, [key]: value }));
  }

  async function copyCardLink() {
    await copyTextToClipboard(monsterCardLink(monsterId, options));
    setCopyStatus('Link copied');
  }

  async function copyHtml() {
    await copyTextToClipboard(html);
    setCopyStatus('HTML copied');
  }

  return (
    <div className={`app monsterCardPage monsterCardTheme-${options.style} monsterCardMode-${options.mode}`}>
      <header className="topbar monsterCardTopbar">
        <div>
          <h1>{monster?.Name || 'Creature card'}</h1>
          <p>Read-only statblock and summary card.</p>
        </div>
      </header>

      <main className="monsterCardShell">
        <div className="monsterCardToolbar" aria-label="Card options">
          <div className="monsterCardControlRows">
            <SegmentedInput
              value={options.mode}
              onChange={(value) => setOption('mode', value)}
              options={monsterCardModes}
              className="monsterCardModeInput"
            />
            <SegmentedInput
              value={options.style}
              onChange={(value) => setOption('style', value)}
              options={monsterCardStyles}
              className="monsterCardStyleInput"
            />
          </div>
          <div className="monsterCardActionRow">
            <label className="monsterCardSwitch">
              <input
                type="checkbox"
                checked={options.html}
                onChange={(event) => setOption('html', event.target.checked)}
              />
              HTML
            </label>
            <button type="button" className="monsterCardCopyButton" onClick={copyCardLink}>
              <LinkIcon size={16} /> Copy link
            </button>
            {options.html && (
              <button type="button" className="monsterCardCopyHtmlButton" onClick={copyHtml} disabled={!html}>
                <Clipboard size={16} /> Copy HTML
              </button>
            )}
            {copyStatus && <span className="monsterCardStatus">{copyStatus}</span>}
          </div>
        </div>

        {loading && <p className="monsterDirectStatus">Loading...</p>}
        {error && <p className="monsterDirectStatus error">{error}</p>}
        {monster && <MonsterSummaryCard monster={monster} options={options} />}

        {options.html && html && (
          <textarea className="monsterCardHtml" readOnly value={html} aria-label="Generated card HTML" />
        )}
      </main>
    </div>
  );
}

function MonsterSearchPage(props) {
  return (
    <CreatureSearchPage
      {...props}
      currentPage="monsters"
      apiPath="monsters"
      title="PF2 Monster Search"
      subtitle="Search pf2.vwMonsterList for creatures, excluding NPCs."
      detailTitle="Double-click to open full monster details"
      allowUserAdd
    />
  );
}

function NpcSearchPage(props) {
  return (
    <CreatureSearchPage
      {...props}
      currentPage="npcs"
      apiPath="npcs"
      title="PF2 NPC Search"
      subtitle="Search pf2.vwMonsterList for NPCs."
      detailTitle="Double-click to open full NPC details"
    />
  );
}

function FeatDetailCard({ feat }) {
  return (
    <div className="detailCard">
      <div className="detailTop">
        <div className="noArt"><Award /></div>
        <div>
          <h2>{feat.Name}</h2>
          <div className="muted">Level {feat.Level ?? '?'} {feat.FeatType || ''} {feat.Rarity || ''}</div>
          <div className="chips">
            {feat.Traits && <span>{feat.Traits}</span>}
            {feat.SourceBook && (
              <span>
                <SourceBookLinks
                  sourceBook={feat.SourceBook}
                  sourcePurchaseUrl={feat.SourcePurchaseURL}
                  linkClassName="detail-link"
                  showPage={false}
                />
              </span>
            )}
            {feat.PFS && <span>{feat.PFS}</span>}
            {feat.IsStandardAncestryFeat && <span>Standard ancestry</span>}
          </div>
          {feat.AonUrl && <a href={feat.AonUrl} target="_blank" rel="noreferrer">Open AoN <ExternalLink size={13} /></a>}
        </div>
      </div>
      <div className="detailBlock"><b>Summary</b><p>{feat.Summary || '-'}</p></div>
      <div className="detailBlock">
        <b>Source</b>
        <p>
          {feat.SourceBook ? (
            <SourceBookLinks
              sourceBook={feat.SourceBook}
              sourcePurchaseUrl={feat.SourcePurchaseURL}
              sourcePage={feat.SourcePage}
              linkClassName="detail-link"
            />
          ) : '-'}
        </p>
      </div>
    </div>
  );
}

function EquipmentDetailCard({ item }) {
  return (
    <div className="detailCard">
      <div className="detailTop">
        <div className="noArt"><Package /></div>
        <div>
          <h2>{item.Name}</h2>
          <div className="muted">Level {item.Level ?? '?'} {item.EquipmentType || ''} {item.Rarity || ''}</div>
          <div className="chips">
            {item.Traits && <span>{item.Traits}</span>}
            {item.ItemCategory && <span>{item.ItemCategory}</span>}
            {item.SourceBook && (
              <span>
                <SourceBookLinks
                  sourceBook={item.SourceBook}
                  sourcePurchaseUrl={item.SourcePurchaseURL}
                  linkClassName="detail-link"
                  showPage={false}
                />
              </span>
            )}
          </div>
          {item.AonUrl && <a href={item.AonUrl} target="_blank" rel="noreferrer">Open AoN <ExternalLink size={13} /></a>}
        </div>
      </div>
      <div className="statLine">
        <b>Price</b> {item.PriceText || '-'} <b>Bulk</b> {item.BulkText || '-'}
      </div>
      <div className="statLine">
        <b>Weapon</b> {item.WeaponCategory || '-'} <b>Armor</b> {item.ArmorCategory || '-'}
      </div>
      <div className="detailBlock"><b>Summary</b><p>{item.Summary || '-'}</p></div>
      <div className="detailBlock">
        <b>Source</b>
        <p>
          {item.SourceBook ? (
            <SourceBookLinks
              sourceBook={item.SourceBook}
              sourcePurchaseUrl={item.SourcePurchaseURL}
              sourcePage={item.SourcePage}
              linkClassName="detail-link"
            />
          ) : '-'}
        </p>
      </div>
    </div>
  );
}

function SpellDetailCard({ spell }) {
  return (
    <div className="detailCard">
      <div className="detailTop">
        <div className="noArt"><BookOpen /></div>
        <div>
          <h2>{spell.Name}</h2>
          <div className="muted">Rank {spell.Rank ?? '?'} {spell.SpellType || ''} {spell.Rarity || ''}</div>
          <div className="chips">
            {spell.Traditions && <span>{spell.Traditions}</span>}
            {spell.Traits && <span>{spell.Traits}</span>}
            {spell.SourceBook && (
              <span>
                <SourceBookLinks
                  sourceBook={spell.SourceBook}
                  sourcePurchaseUrl={spell.SourcePurchaseURL}
                  linkClassName="detail-link"
                  showPage={false}
                />
              </span>
            )}
          </div>
          {spell.AonUrl && <a href={spell.AonUrl} target="_blank" rel="noreferrer">Open AoN <ExternalLink size={13} /></a>}
        </div>
      </div>
      <div className="statLine">
        <b>Actions</b> {spell.Actions || '-'} <b>Defense</b> {spell.Defense || '-'}
      </div>
      <div className="statLine">
        <b>Range</b> {spell.RangeText || '-'} <b>Area</b> {spell.Area || '-'} <b>Duration</b> {spell.Duration || '-'}
      </div>
      <div className="detailBlock"><b>Summary</b><p>{spell.Summary || '-'}</p></div>
      <div className="detailBlock"><b>Heighten</b><p>{spell.Heighten || '-'}</p></div>
      <div className="detailBlock">
        <b>Source</b>
        <p>
          {spell.SourceBook ? (
            <SourceBookLinks
              sourceBook={spell.SourceBook}
              sourcePurchaseUrl={spell.SourcePurchaseURL}
              sourcePage={spell.SourcePage}
              linkClassName="detail-link"
            />
          ) : '-'}
        </p>
      </div>
    </div>
  );
}

function DetailCard({ monster }) {
  return (
    <div className="detailCard">
      <div className="detailTop">
        <MonsterArtThumbnail
          imageUrl={getMonsterImageUrl(monster, 'full')}
          alt={monster.Name}
          className="detailArt"
        />
        <div>
          <h2>{monster.Name}</h2>
          <div className="muted">Level {monster.Level ?? '?'} {monster.Rarity || ''} {monster.Size || ''}</div>
          <div className="chips">
            {monster.Alignment && <span>{monster.Alignment}</span>}
            {monster.Family && <span>{monster.Family}</span>}
            {monster.IsNPC && <span>NPC</span>}
            {monster.IsUnique && <span>Unique</span>}
          </div>
          {monster.AonUrl && !isDuplicateSourceUrl(monster.AonUrl, monster.SourcePurchaseURL) && (
            <a href={monster.AonUrl} target="_blank" rel="noreferrer">Open AoN <ExternalLink size={13} /></a>
          )}
        </div>
      </div>
      <div className="statLine">
        <b>HP</b> {monster.HP ?? '-'} <b>AC</b> {monster.AC ?? '-'} <b>Fort</b> {monster.Fortitude ?? '-'} <b>Ref</b> {monster.Reflex ?? '-'} <b>Will</b> {monster.Will ?? '-'}
      </div>
      <div className="statLine"><b>Perception</b> {monster.Perception ?? '-'} <b>Speed</b> {monster.Speed || '-'}</div>
      <div className="detailBlock"><b>Languages</b><p>{monster.Languages || '-'}</p></div>
      <div className="detailBlock"><b>Skills</b><p>{monster.Skills || '-'}</p></div>
      <div className="detailBlock">
        <b>Source</b>
        <p>
          {monster.SourceBook ? (
            <SourceBookLinks
              sourceBook={monster.SourceBook}
              sourcePurchaseUrl={monster.SourcePurchaseURL}
              sourcePage={monster.SourcePage}
              linkClassName="detail-link"
            />
          ) : '-'}
        </p>
      </div>
    </div>
  );
}

function monsterCardMarkdown(rawMD) {
  if (looksLikeHtmlStatBlock(rawMD)) {
    return { descriptionMD: '', statBlockMD: htmlStatBlockToText(rawMD) };
  }
  return {
    descriptionMD: extractMarkdownDescriptionMonster(rawMD),
    statBlockMD: extractMarkdownRemainderMonster(rawMD)
  };
}

function MonsterSummaryCard({ monster, options }) {
  const { rawMD } = splitEntityFields(monster);
  const { descriptionMD, statBlockMD } = useMemo(() => monsterCardMarkdown(rawMD), [rawMD]);
  const imageUrl = getMonsterImageUrl(monster, 'full');
  const showImage = options.mode === 'full' || options.mode === 'image';
  const showStats = options.mode === 'full' || options.mode === 'statblock';
  const showDescription = options.mode === 'full' || options.mode === 'description';
  const showExperimental = options.mode === 'experimental';

  return (
    <article className="monsterSummaryCard" aria-label={`${monster.Name} read-only card`}>
      <header className="monsterSummaryHeader">
        <div>
          <h2>{monster.Name}</h2>
          <p>
            Creature {monster.Level ?? '?'} · {monster.Rarity || '-'} · {monster.Size || '-'} · {monster.Alignment || '-'}
          </p>
        </div>
        {monster.SourceBook && (
          <span className="monsterSummarySource">
            <SourceBookLinks
              sourceBook={monster.SourceBook}
              sourcePurchaseUrl={monster.SourcePurchaseURL}
              sourcePage={monster.SourcePage}
              linkClassName="detail-link"
            />
          </span>
        )}
      </header>

      {showImage && imageUrl && (
        <img className="monsterSummaryImage" src={imageUrl} alt={monster.Name} />
      )}

      {showExperimental && (
        <ExperimentalMonsterCard monster={monster} rawMD={rawMD} />
      )}

      {showStats && (
        <>
          <section className="monsterSummaryStats" aria-label="Stat block">
            {[
              ['HP', monster.HP],
              ['AC', monster.AC],
              ['Fortitude', monster.Fortitude],
              ['Reflex', monster.Reflex],
              ['Will', monster.Will],
              ['Perception', monster.Perception],
              ['Speed', monster.Speed],
              ['Skills', monster.Skills],
              ['Languages', monster.Languages],
              ['Senses', monster.Senses],
              ['Str', signedStat(monster.StrMod)],
              ['Dex', signedStat(monster.DexMod)],
              ['Con', signedStat(monster.ConMod)],
              ['Int', signedStat(monster.IntMod)],
              ['Wis', signedStat(monster.WisMod)],
              ['Cha', signedStat(monster.ChaMod)],
              ['Items', monster.Items],
              ['Family', monster.Family]
            ].map(([label, value]) => (
              <div key={label} className="monsterSummaryStat">
                <strong>{label}</strong>
                <span>{value ?? '-'}</span>
              </div>
            ))}
          </section>

          {statBlockMD && (
            <MarkdownViewer rawMD={statBlockMD} className="monsterSummaryStatblock" />
          )}
        </>
      )}

      {showDescription && descriptionMD && (
        <MarkdownViewer rawMD={descriptionMD} className="monsterSummaryDescription" />
      )}
    </article>
  );
}

function signedStat(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return value ?? '-';
  return number > 0 ? `+${number}` : String(number);
}

function ExperimentalMonsterCard({ monster, rawMD }) {
  const { special } = useMemo(() => splitExperimentalMonsterRules(rawMD), [rawMD]);
  const abilities = useMemo(() => getExperimentalAbilities(rawMD), [rawMD]);
  const traitChips = [
    monster.Alignment,
    monster.Size,
    ...(monster.Family ? String(monster.Family).split(',').map((part) => part.trim()) : [])
  ].filter(Boolean);

  return (
    <section className="monsterExperimentalCard" aria-label="Experimental front and back card">
      <div className="monsterExperimentalPanel monsterExperimentalStandardPanel">
        <div className="monsterExperimentalPanelHeader">
          <span>Top</span>
          <strong>Standard</strong>
        </div>

        <h3>{monster.Name} Creature {monster.Level ?? '?'}</h3>
        <div className="monsterExperimentalChips">
          {traitChips.map((trait) => <span key={trait}>{trait}</span>)}
        </div>

        <div className="monsterExperimentalLines">
          <div><strong>Source</strong> {monster.SourceBook ? (
            <SourceBookLinks
              sourceBook={monster.SourceBook}
              sourcePurchaseUrl={monster.SourcePurchaseURL}
              sourcePage={monster.SourcePage}
              linkClassName="detail-link"
            />
          ) : '-'}</div>
          <div><strong>Perception</strong> {signedStat(monster.Perception)}{monster.Senses ? `; ${monster.Senses}` : ''}</div>
          <div><strong>Languages</strong> {monster.Languages || '-'}</div>
          <div><strong>Skills</strong> {monster.Skills || '-'}</div>
        </div>

        <div className="monsterExperimentalAbilityGrid">
          {[
            ['Str', monster.StrMod],
            ['Dex', monster.DexMod],
            ['Con', monster.ConMod],
            ['Int', monster.IntMod],
            ['Wis', monster.WisMod],
            ['Cha', monster.ChaMod]
          ].map(([label, value]) => (
            <div key={label}><strong>{label}</strong> {signedStat(value)}</div>
          ))}
        </div>

        <div className="monsterExperimentalLines monsterExperimentalDefenseLines">
          <div><strong>AC</strong> {monster.AC ?? '-'}</div>
          <div><strong>Fort</strong> {signedStat(monster.Fortitude)}, <strong>Ref</strong> {signedStat(monster.Reflex)}, <strong>Will</strong> {signedStat(monster.Will)}</div>
          <div><strong>HP</strong> {monster.HP ?? '-'}</div>
          {monster.Immunities && <div><strong>Immunities</strong> {monster.Immunities}</div>}
          {monster.Resistances && <div><strong>Resistances</strong> {monster.Resistances}</div>}
          {monster.Weaknesses && <div><strong>Weaknesses</strong> {monster.Weaknesses}</div>}
          <div><strong>Speed</strong> {monster.Speed || '-'}</div>
        </div>

      </div>

      <div className="monsterExperimentalBreak" />

      <div className="monsterExperimentalAbilityArea">
        <div className="monsterExperimentalPanelHeader monsterExperimentalAbilityAreaHeader">
          <span>Bottom</span>
          <strong>Abilities</strong>
        </div>

        {abilities.length ? (
          <ExperimentalCompactAbilities abilities={abilities} />
        ) : special ? (
          <MarkdownViewer rawMD={special} className="monsterExperimentalSpecialMd" />
        ) : (
          <p className="monsterExperimentalEmpty">No abilities found.</p>
        )}
      </div>
    </section>
  );
}

function ExperimentalCompactAbilities({ abilities }) {
  return (
    <div className="monsterExperimentalCompactBack">
      {abilities.map((ability, index) => {
        const badges = getExperimentalActionBadges(ability);
        return (
          <section className="monsterExperimentalAbility" key={`${ability.title}-${index}`}>
            <div className="monsterExperimentalAbilityHead">
              <h4>{ability.title}</h4>
              {badges.length > 0 && (
                <div className="monsterExperimentalBadges" aria-label="Action symbols">
                  {badges.map((badge) => (
                    <span key={`${ability.title}-${badge.symbol}-${badge.label}`} title={badge.label}>
                      {badge.symbol}
                    </span>
                  ))}
                </div>
              )}
            </div>
            {ability.body && (
              <div className="monsterExperimentalAbilityBody">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{ a: MarkdownLink }}
                >
                  {compactRulesMarkdown(ability.body)}
                </ReactMarkdown>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function isDuplicateSourceUrl(aonUrl, sourcePurchaseUrl) {
  if (!aonUrl) return true;
  return String(sourcePurchaseUrl || '')
    .split(',')
    .map((part) => part.trim())
    .includes(aonUrl);
}

function isUrlField(key, value) {
  return (
    key.toLowerCase().includes('url') &&
    key !== 'SourcePurchaseURL' &&
    typeof value === 'string' &&
    value.startsWith('http')
  );
}

function SourceBookLinks({
  sourceBook,
  sourcePurchaseUrl,
  sourcePage,
  className = '',
  linkClassName = 'modal-link',
  showPage = true
}) {
  if (!sourceBook) return showPage && sourcePage ? `pg. ${sourcePage}` : null;

  const names = String(sourceBook).split(',').map((part) => part.trim()).filter(Boolean);
  const urls = sourcePurchaseUrl
    ? String(sourcePurchaseUrl).split(',').map((part) => part.trim())
    : [];

  return (
    <span className={className}>
      {names.map((name, index) => {
        const url = urls[index] || '';
        const separator = index > 0 ? ', ' : '';

        if (url.startsWith('http')) {
          return (
            <span key={`${name}-${index}`}>
              {separator}
              <a href={url} target="_blank" rel="noreferrer" className={linkClassName}>
                {name}
              </a>
            </span>
          );
        }

        return (
          <span key={`${name}-${index}`}>
            {separator}
            {name}
          </span>
        );
      })}
      {showPage && sourcePage ? ` pg. ${sourcePage}` : ''}
    </span>
  );
}

function isRawField(key) {
  return key.toLowerCase().startsWith('raw');
}

function getCaseInsensitiveField(record, fieldName) {
  const target = fieldName.toLowerCase();
  const entry = Object.entries(record).find(([key]) => key.toLowerCase() === target);
  return entry ? entry[1] : undefined;
}

const localMarkdownRoutes = new Set([
  '/',
  '/monsters',
  '/npcs',
  '/spells',
  '/feats',
  '/equipment'
]);

function isSupportedMarkdownHref(href) {
  if (!href) return false;

  try {
    const url = new URL(href, window.location.origin);

    if (url.origin !== window.location.origin) {
      return url.protocol === 'http:' || url.protocol === 'https:';
    }

    return localMarkdownRoutes.has(url.pathname.toLowerCase())
      || /^\/monsters\/-?\d+$/i.test(url.pathname)
      || /^\/monsters\/-?\d+\/card2?$/i.test(url.pathname)
      || /^\/equipment\/-?\d+$/i.test(url.pathname)
      || /^\/equipment\/-?\d+\/card2$/i.test(url.pathname)
      || /^\/feats\/-?\d+\/card2$/i.test(url.pathname)
      || /^\/spells\/-?\d+\/card2$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function MarkdownLink({ href, children }) {
  if (!isSupportedMarkdownHref(href)) {
    return <span>{children}</span>;
  }

  const url = new URL(href, window.location.origin);
  const isExternal = url.origin !== window.location.origin;

  return (
    <a
      href={href}
      target={isExternal ? '_blank' : undefined}
      rel={isExternal ? 'noreferrer' : undefined}
    >
      {children}
    </a>
  );
}

function MarkdownViewer({ rawMD, className = '' }) {
  return (
    <div className={`modal-md ${className}`.trim()}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{ a: MarkdownLink }}
      >
        {rawMD}
      </ReactMarkdown>
    </div>
  );
}

function MarkdownPopoutModal({ label = 'MD', rawMD, onClose }) {
  return (
    <div className="md-popout-backdrop" onClick={onClose}>
      <div className="md-popout-modal" onClick={(e) => e.stopPropagation()}>
        <div className="md-popout-header">
          <span>{label}</span>
          <button className="modal-close" onClick={onClose}>x</button>
        </div>

        <MarkdownViewer rawMD={rawMD} className="modal-md-popout" />
      </div>
    </div>
  );
}

function getImagePopoutDisplaySize(naturalSize, viewport) {
  const verticalMargin = 48;
  const horizontalMargin = 44;
  const chromeHeight = 90;
  const modalHorizontalPadding = 32;

  const maxWidth = viewport.width - horizontalMargin - modalHorizontalPadding;
  const maxHeight = viewport.height - (verticalMargin * 2) - chromeHeight;
  const widthScale = maxWidth / naturalSize.width;
  const heightScale = maxHeight / naturalSize.height;
  const scale = Math.min(1, widthScale, heightScale);

  return {
    width: Math.round(naturalSize.width * scale),
    height: Math.round(naturalSize.height * scale)
  };
}

function ImagePopoutModal({ imageUrl, alt = 'Art', onClose }) {
  const [naturalSize, setNaturalSize] = useState(null);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }));

  useEffect(() => {
    function handleResize() {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight
      });
    }

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const img = new Image();

    img.onload = () => {
      if (!cancelled) {
        setNaturalSize({
          width: img.naturalWidth,
          height: img.naturalHeight
        });
      }
    };

    img.onerror = () => {
      if (!cancelled) setNaturalSize(null);
    };

    img.src = imageUrl;

    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const displaySize = useMemo(() => (
    naturalSize ? getImagePopoutDisplaySize(naturalSize, viewport) : null
  ), [naturalSize, viewport]);

  const dimensionLabel = naturalSize
    ? `${naturalSize.width} × ${naturalSize.height}`
    : 'Loading…';

  return (
    <div className="image-popout-backdrop" onClick={onClose}>
      <div className="image-popout-modal" onClick={(e) => e.stopPropagation()}>
        <div className="image-popout-header">
          <span>{dimensionLabel}</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="image-popout-content">
          <img
            src={imageUrl}
            alt={alt}
            width={displaySize?.width}
            height={displaySize?.height}
            style={displaySize ? {
              width: displaySize.width,
              height: displaySize.height
            } : undefined}
          />
        </div>
      </div>
    </div>
  );
}

function renderModalValue(key, value, record) {
  if (key === 'SourceBook') {
    return (
      <SourceBookLinks
        sourceBook={value}
        sourcePurchaseUrl={record?.SourcePurchaseURL}
        sourcePage={record?.SourcePage}
        showPage={false}
      />
    );
  }

  if (value === null || value === undefined) return '';

  if (isUrlField(key, value)) {
    return (
      <a href={value} target="_blank" rel="noreferrer" className="modal-link">
        {value}
      </a>
    );
  }

  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }

  return String(value);
}

function splitEntityFields(record) {
  const rawMD = getCaseInsensitiveField(record, 'RawMD') ?? '';
  const normalFields = Object.entries(record).filter(([key]) => (
    !isRawField(key) && key !== 'SourcePurchaseURL'
  ));
  const rawFields = Object.entries(record).filter(([key]) => (
    isRawField(key) && key.toLowerCase() !== 'rawmd'
  ));

  return { rawMD, normalFields, rawFields };
}

function isCustomArtUrl(url) {
  return /\/api\/(user-monsters|user-equipment|custom-feats|custom-spells)\//i.test(String(url || ''));
}

function MonsterArtThumbnail({ imageUrl, alt = '', size = 18, className = '' }) {
  const { artEnabled } = useArt();
  const [failed, setFailed] = useState(false);
  const [src, setSrc] = useState(imageUrl);
  const emptyFrame = className.includes('detailArt')
    ? <div className="noArt" aria-hidden="true" />
    : <span className="artFrame" aria-hidden="true" />;

  useEffect(() => {
    setFailed(false);
    setSrc(imageUrl);
  }, [imageUrl]);

  if (!artEnabled && !isCustomArtUrl(imageUrl)) return emptyFrame;

  if (!src || failed) {
    return className.includes('detailArt')
      ? <div className="noArt"><ImageIcon size={size} /></div>
      : <ImageIcon size={size} className={className} />;
  }

  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => {
        const full = typeof imageUrl === 'string' ? imageUrl.replace('/image/thumb', '/image') : '';
        if (full && full !== src) {
          setSrc(full);
          return;
        }
        setFailed(true);
      }}
    />
  );
}

function ModalArt({ imageUrl, imageUrls, fallbackUrl = '', alt, fallbackIcon, onImageOpen, canUpload = false, canReplace = false, onEmptyClick }) {
  const { artEnabled } = useArt();
  const slides = (Array.isArray(imageUrls) ? imageUrls : [imageUrl]).filter(Boolean);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(false);
  const [src, setSrc] = useState(slides[0] || '');
  const [menu, setMenu] = useState(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const slideKey = slides.join('|');

  useEffect(() => {
    setIndex(0);
    setSrc(slides[0] || '');
    setFailed(false);
    setMenu(null);
  }, [slideKey]);

  function openReplaceMenu(event) {
    if (!canReplace || !onEmptyClick) return;
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY });
  }

  function showSlide(next) {
    const count = slides.length;
    if (count < 2) return;
    const wrapped = (next + count) % count;
    setIndex(wrapped);
    setSrc(slides[wrapped]);
    setFailed(false);
  }

  if (!artEnabled && !isCustomArtUrl(imageUrl) && !slides.some(isCustomArtUrl) && !(canUpload && onEmptyClick)) {
    return <div className="modal-no-art" aria-hidden="true" />;
  }

  if (src && !failed) {
    return (
      <div className="modal-art-frame" onContextMenu={openReplaceMenu}>
        <img
          className="modal-image modal-image-clickable"
          src={src}
          alt={alt}
          title="Double-click to view full size"
          onError={() => {
            if (fallbackUrl && src !== fallbackUrl) {
              setSrc(fallbackUrl);
              return;
            }
            setFailed(true);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onImageOpen?.(src);
          }}
        />
        {slides.length > 1 && (
          <>
            <button type="button" className="modal-art-nav prev" aria-label="Previous image" onClick={(e) => { e.stopPropagation(); showSlide(index - 1); }}>‹</button>
            <button type="button" className="modal-art-nav next" aria-label="Next image" onClick={(e) => { e.stopPropagation(); showSlide(index + 1); }}>›</button>
            <div className="modal-art-dots">
              {slides.map((slide, slideIndex) => (
                <button
                  type="button"
                  key={slide}
                  className={slideIndex === index ? 'active' : ''}
                  aria-label={`Image ${slideIndex + 1}`}
                  onClick={(e) => { e.stopPropagation(); showSlide(slideIndex); }}
                />
              ))}
            </div>
          </>
        )}
        {canReplace && onEmptyClick && (
          <button
            type="button"
            className="modal-replace-art"
            title="Replace art"
            onClick={(e) => {
              e.stopPropagation();
              onEmptyClick();
            }}
          >
            Replace art
          </button>
        )}
        {menu && (
          <RowContextMenu
            x={menu.x}
            y={menu.y}
            zIndex={10030}
            onClose={closeMenu}
            items={[{
              label: 'Replace art',
              onClick: () => {
                closeMenu();
                onEmptyClick();
              }
            }]}
          />
        )}
      </div>
    );
  }

  if (canUpload && onEmptyClick) {
    return (
      <button
        type="button"
        className="modal-no-art modal-no-art-upload"
        title="Click to upload art"
        onClick={(e) => {
          e.stopPropagation();
          onEmptyClick();
        }}
      >
        {fallbackIcon}
        <span>Upload art</span>
      </button>
    );
  }

  return <div className="modal-no-art">{fallbackIcon}</div>;
}

function ModalDescriptionPanel({ descriptionMD, rawMD, onPopout }) {
  if (!descriptionMD) return null;

  return (
    <div className="modal-description-panel">
      <div className="modal-section-title-row">
        <h3>Description</h3>
        {rawMD && (
          <button className="modal-small-button" onClick={onPopout}>
            Pop out
          </button>
        )}
      </div>
      <MarkdownViewer rawMD={descriptionMD} className="modal-description-md" />
    </div>
  );
}

function ModalMdSection({ rawMD, onPopout }) {
  if (!rawMD) return null;

  return (
    <div className="modal-section">
      <div className="modal-section-title-row">
        <h3>MD</h3>
        <button className="modal-small-button" onClick={onPopout}>
          Pop out
        </button>
      </div>
      <MarkdownViewer rawMD={rawMD} />
    </div>
  );
}

function ModalAllFieldsSection({ title, normalFields, record }) {
  return (
    <div className="modal-section">
      <h3>{title}</h3>
      <div className="modal-field-grid">
        {normalFields.map(([key, value]) => (
          <div className="modal-field" key={key}>
            <div className="modal-field-label">{key}</div>
            <div className="modal-field-value">{renderModalValue(key, value, record)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ModalRawFieldsSection({ rawFields }) {
  if (rawFields.length === 0) return null;

  return (
    <div className="modal-section">
      <details>
        <summary className="raw-summary">Raw Fields</summary>

        <div className="modal-field-grid raw-fields">
          {rawFields.map(([key, value]) => (
            <div className="modal-field" key={key}>
              <div className="modal-field-label">{key}</div>
              <pre className="modal-raw">{String(value ?? '')}</pre>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

function ModalPopouts({
  rawMD,
  isMDPopoutOpen,
  onCloseMD,
  imageUrl,
  imageAlt,
  isImagePopoutOpen,
  onCloseImage
}) {
  return (
    <>
      {isMDPopoutOpen && (
        <MarkdownPopoutModal rawMD={rawMD} onClose={onCloseMD} />
      )}

      {isImagePopoutOpen && imageUrl && (
        <ImagePopoutModal imageUrl={imageUrl} alt={imageAlt} onClose={onCloseImage} />
      )}
    </>
  );
}

function ArtUploadModal({ monsterName, onClose, onUpload, replacing = false }) {
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const fileInputRef = useRef(null);
  const surfaceRef = useRef(null);
  const handleFileRef = useRef(null);

  async function handleFile(file) {
    if (!file || submitting) return;
    if (!file.type.startsWith('image/')) {
      setError('Paste or choose a PNG, JPEG, or WebP image (max 5 MB, 4096px).');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const dataUrl = await fileToArtDataUrl(file);
      setPreviewUrl(dataUrl);
      await onUpload(dataUrl);
    } catch (err) {
      setError(err.message || String(err));
      setSubmitting(false);
    }
  }

  handleFileRef.current = handleFile;

  useEffect(() => {
    surfaceRef.current?.focus();
  }, []);

  useEffect(() => {
    function handlePaste(event) {
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find((item) => item.type.startsWith('image/'));
      if (!imageItem) return;
      event.preventDefault();
      handleFileRef.current?.(imageItem.getAsFile());
    }

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  return (
    <div className="image-popout-backdrop" onClick={onClose}>
      <div className="art-upload-modal" onClick={(e) => e.stopPropagation()}>
        <div className="userMonsterModalHeader">
          <div>
            <h2>{replacing ? 'Replace art' : 'Upload art'}</h2>
            <p>{monsterName}</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} disabled={submitting}>×</button>
        </div>

        <div
          ref={surfaceRef}
          className="art-upload-surface"
          tabIndex={0}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDrop={(event) => {
            event.preventDefault();
            handleFile(event.dataTransfer.files?.[0]);
          }}
        >
          {previewUrl ? (
            <img src={previewUrl} alt="Selected art" />
          ) : (
            <span>Copy and paste an image here, or drop a file</span>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          hidden
          onChange={(event) => {
            handleFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />

        {error && <p className="error">{error}</p>}

        <div className="actions userMonsterActions">
          <button type="button" className="primary" disabled={submitting} onClick={() => fileInputRef.current?.click()}>
            Choose file
          </button>
          <button type="button" onClick={onClose} disabled={submitting}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function MonsterModal({ monster, onClose, onArtUploaded }) {
  const [isMDPopoutOpen, setIsMDPopoutOpen] = useState(false);
  const [isImagePopoutOpen, setIsImagePopoutOpen] = useState(false);
  const [isArtUploadOpen, setIsArtUploadOpen] = useState(false);
  const modalRef = useRef(null);
  const { rawMD, normalFields, rawFields } = splitEntityFields(monster);
  const descriptionMD = useMemo(() => extractMarkdownDescriptionMonster(rawMD), [rawMD]);
  const { artEnabled, artCanUpload, adminEnabled } = useArt();
  const showArt = artEnabled || isCustomArtUrl(monster.ImageUrl);
  const imageUrl = showArt ? getMonsterImageUrl(monster, 'full') : '';
  const slotUrls = showArt
    ? [monster.ImageUrlOpaque, monster.ImageUrlTransparent].filter(Boolean)
    : [];
  const portraitUrls = slotUrls.length ? slotUrls : (imageUrl ? [imageUrl] : []);
  const [popoutUrl, setPopoutUrl] = useState('');
  const fallbackImageUrl = showArt && monster.ImageUrl && monster.ImageUrl !== imageUrl
    ? monster.ImageUrl
    : '';

  useEffect(() => {
    setIsMDPopoutOpen(false);
    setIsImagePopoutOpen(false);
    setIsArtUploadOpen(false);
    modalRef.current?.scrollTo(0, 0);
  }, [monster.MonsterId]);

  useModalEscape({
    onClose,
    isMDPopoutOpen,
    setIsMDPopoutOpen,
    isImagePopoutOpen,
    setIsImagePopoutOpen,
    isArtUploadOpen,
    setIsArtUploadOpen
  });

  async function uploadMonsterArt(imageDataUrl) {
    const isUser = isUserGeneratedMonster(monster);
    const userMonsterId = isUser ? getUserMonsterId(monster) : null;
    const url = isUser
      ? `/api/user-monsters/${userMonsterId}/image`
      : `/api/monsters/${monster.MonsterId}/image`;

    if (isUser && !userMonsterId) {
      throw new Error('Could not determine user monster id.');
    }

    const res = await fetchApi(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl })
    });
    if (!res.ok) throw new Error(await readApiError(res));
    const data = await res.json();
    const nextUrl = cacheBustImageUrl(data.imageUrl || getMonsterImageUrl({
      ...monster,
      ImageUrl: isUser
        ? `/api/user-monsters/${userMonsterId}/image/thumb`
        : `/api/monsters/${monster.MonsterId}/image/thumb`
    }, 'thumb'));
    onArtUploaded?.(monster, nextUrl, {
      ImageUrlOpaque: data.imageUrlOpaque ? cacheBustImageUrl(data.imageUrlOpaque) : null,
      ImageUrlTransparent: data.imageUrlTransparent ? cacheBustImageUrl(data.imageUrlTransparent) : null
    });
    setIsArtUploadOpen(false);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="monster-modal" ref={modalRef} onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>×</button>

        <div className="modal-top-row">
          <div className="modal-header">
            <ModalArt
              imageUrl={imageUrl}
              imageUrls={portraitUrls}
              fallbackUrl={fallbackImageUrl}
              alt={monster.Name}
              fallbackIcon={<ImageIcon />}
              onImageOpen={(url) => {
                setPopoutUrl(url || imageUrl);
                setIsImagePopoutOpen(true);
              }}
              canUpload={artCanUpload}
              canReplace={adminEnabled || artCanUpload}
              onEmptyClick={() => setIsArtUploadOpen(true)}
            />

            <div>
              <h2 className="modal-title">{monster.Name}</h2>
              <div className="modal-subtitle">
                Level {monster.Level ?? '?'} · {monster.Rarity || '-'} · {monster.Size || '-'} · {monster.Alignment || '-'}
              </div>

              <div className="modal-pill-row">
                {monster.Family && <span className="modal-pill">{monster.Family}</span>}
                {monster.SourceBook && (
                  <span className="modal-pill">
                    <SourceBookLinks
                      sourceBook={monster.SourceBook}
                      sourcePurchaseUrl={monster.SourcePurchaseURL}
                      linkClassName="modal-pill-link"
                      showPage={false}
                    />
                  </span>
                )}
                {monster.IsNPC && <span className="modal-pill">NPC</span>}
                {monster.IsUnique && <span className="modal-pill">Unique</span>}
              </div>

              {monster.AonUrl && !isDuplicateSourceUrl(monster.AonUrl, monster.SourcePurchaseURL) && (
                <a className="modal-link" href={monster.AonUrl} target="_blank" rel="noreferrer">
                  Open AoN <ExternalLink size={13} />
                </a>
              )}

              <div className="modal-action-row">
                <button
                  type="button"
                  className="modal-small-button"
                  onClick={() => window.open(monsterCardLink(monster.MonsterId), `monster-summary-${monster.MonsterId}`, 'popup=yes,width=920,height=900')}
                >
                  <Clipboard size={15} /> Summary
                </button>
                <button
                  type="button"
                  className="modal-small-button"
                  onClick={() => window.open(monsterStatCardLink(monster.MonsterId), `monster-stat-card-${monster.MonsterId}`, 'popup=yes,width=760,height=980')}
                >
                  <Clipboard size={15} /> Stat card
                </button>
              </div>
            </div>
          </div>

          <ModalDescriptionPanel
            descriptionMD={descriptionMD}
            rawMD={rawMD}
            onPopout={() => setIsMDPopoutOpen(true)}
          />
        </div>

        <div className="modal-section">
          <h3>Core Stats</h3>
          <div className="modal-stat-grid">
            {['HP','AC','Fortitude','Reflex','Will','Perception','StrMod','DexMod','ConMod','IntMod','WisMod','ChaMod'].map((key) => (
              <div key={key} className="modal-stat">
                <span className="modal-stat-label">{key}</span>
                <span className="modal-stat-value">{monster[key] ?? '-'}</span>
              </div>
            ))}
          </div>
        </div>

        <ModalAllFieldsSection title="All Monster Fields" normalFields={normalFields} record={monster} />
        <ModalMdSection rawMD={rawMD} onPopout={() => setIsMDPopoutOpen(true)} />
        <ModalRawFieldsSection rawFields={rawFields} />

        <ModalPopouts
          rawMD={rawMD}
          isMDPopoutOpen={isMDPopoutOpen}
          onCloseMD={() => setIsMDPopoutOpen(false)}
          imageUrl={popoutUrl || portraitUrls[0] || imageUrl}
          imageAlt={monster.Name}
          isImagePopoutOpen={isImagePopoutOpen}
          onCloseImage={() => setIsImagePopoutOpen(false)}
        />

        {isArtUploadOpen && (
          <ArtUploadModal
            monsterName={monster.Name}
            replacing={Boolean(imageUrl)}
            onClose={() => setIsArtUploadOpen(false)}
            onUpload={uploadMonsterArt}
          />
        )}
      </div>
    </div>
  );
}

function SpellModal({ spell, onClose }) {
  const [isMDPopoutOpen, setIsMDPopoutOpen] = useState(false);
  const [isImagePopoutOpen, setIsImagePopoutOpen] = useState(false);
  const modalRef = useRef(null);
  const { rawMD, normalFields, rawFields } = splitEntityFields(spell);
  const { descriptionMD, bodyMD } = useMemo(() => {
    const description = extractMarkdownDescriptionFeatsEquipSpells(rawMD);
    return {
      descriptionMD: description,
      bodyMD: description ? extractMarkdownRemainderFeatsEquipSpells(rawMD) : rawMD
    };
  }, [rawMD]);
  const imageUrl = getCaseInsensitiveField(spell, 'ImageUrl') ?? '';

  useEffect(() => {
    setIsMDPopoutOpen(false);
    setIsImagePopoutOpen(false);
    modalRef.current?.scrollTo(0, 0);
  }, [spell.SpellId]);

  useModalEscape({
    onClose,
    isMDPopoutOpen,
    setIsMDPopoutOpen,
    isImagePopoutOpen,
    setIsImagePopoutOpen
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="monster-modal" ref={modalRef} onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>×</button>

        <div className="modal-top-row">
          <div className="modal-header">
            <ModalArt
              imageUrl={imageUrl}
              alt={spell.Name}
              fallbackIcon={<BookOpen />}
              onImageOpen={() => setIsImagePopoutOpen(true)}
            />

            <div>
              <h2 className="modal-title">{spell.Name}</h2>
              <div className="modal-subtitle">
                Rank {spell.Rank ?? '?'} · {spell.SpellType || '-'} · {spell.Rarity || '-'}
              </div>

              <div className="modal-pill-row">
                {spell.Traditions && <span className="modal-pill">{spell.Traditions}</span>}
                {spell.Traits && <span className="modal-pill">{spell.Traits}</span>}
                {spell.SourceBook && (
                  <span className="modal-pill">
                    <SourceBookLinks
                      sourceBook={spell.SourceBook}
                      sourcePurchaseUrl={spell.SourcePurchaseURL}
                      linkClassName="modal-pill-link"
                      showPage={false}
                    />
                  </span>
                )}
              </div>

              {spell.AonUrl && (
                <a className="modal-link" href={spell.AonUrl} target="_blank" rel="noreferrer">
                  Open AoN <ExternalLink size={13} />
                </a>
              )}

              <div className="modal-action-row">
                <button
                  type="button"
                  className="modal-small-button"
                  onClick={() => window.open(spellStatCardLink(spell.SpellId), `spell-stat-card-${spell.SpellId}`, 'popup=yes,width=760,height=980')}
                >
                  <Clipboard size={15} /> Stat card
                </button>
              </div>
            </div>
          </div>

          <ModalDescriptionPanel
            descriptionMD={descriptionMD}
            rawMD={rawMD}
            onPopout={() => setIsMDPopoutOpen(true)}
          />
        </div>

        <div className="modal-section">
          <h3>Cast Details</h3>
          <div className="modal-stat-grid">
            {['Actions','Defense','RangeText','Area','Duration','PFS'].map((key) => (
              <div key={key} className="modal-stat">
                <span className="modal-stat-label">{key}</span>
                <span className="modal-stat-value">{spell[key] ?? '-'}</span>
              </div>
            ))}
          </div>
        </div>

        <ModalAllFieldsSection title="All Spell Fields" normalFields={normalFields} record={spell} />
        <ModalMdSection rawMD={bodyMD} onPopout={() => setIsMDPopoutOpen(true)} />
        <ModalRawFieldsSection rawFields={rawFields} />

        <ModalPopouts
          rawMD={rawMD}
          isMDPopoutOpen={isMDPopoutOpen}
          onCloseMD={() => setIsMDPopoutOpen(false)}
          imageUrl={imageUrl}
          imageAlt={spell.Name}
          isImagePopoutOpen={isImagePopoutOpen}
          onCloseImage={() => setIsImagePopoutOpen(false)}
        />
      </div>
    </div>
  );
}

function FeatModal({ feat, onClose }) {
  const [isMDPopoutOpen, setIsMDPopoutOpen] = useState(false);
  const [isImagePopoutOpen, setIsImagePopoutOpen] = useState(false);
  const modalRef = useRef(null);
  const { rawMD, normalFields, rawFields } = splitEntityFields(feat);
  const { descriptionMD, bodyMD } = useMemo(() => {
    const description = extractMarkdownDescriptionFeatsEquipSpells(rawMD);
    return {
      descriptionMD: description,
      bodyMD: description ? extractMarkdownRemainderFeatsEquipSpells(rawMD) : rawMD
    };
  }, [rawMD]);
  const imageUrl = getCaseInsensitiveField(feat, 'ImageUrl') ?? '';

  useEffect(() => {
    setIsMDPopoutOpen(false);
    setIsImagePopoutOpen(false);
    modalRef.current?.scrollTo(0, 0);
  }, [feat.FeatId]);

  useModalEscape({
    onClose,
    isMDPopoutOpen,
    setIsMDPopoutOpen,
    isImagePopoutOpen,
    setIsImagePopoutOpen
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="monster-modal" ref={modalRef} onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>×</button>

        <div className="modal-top-row">
          <div className="modal-header">
            <ModalArt
              imageUrl={imageUrl}
              alt={feat.Name}
              fallbackIcon={<Award />}
              onImageOpen={() => setIsImagePopoutOpen(true)}
            />

            <div>
              <h2 className="modal-title">{feat.Name}</h2>
              <div className="modal-subtitle">
                Level {feat.Level ?? '?'} · {feat.FeatType || '-'} · {feat.Rarity || '-'}
              </div>

              <div className="modal-pill-row">
                {feat.Traits && <span className="modal-pill">{feat.Traits}</span>}
                {feat.SourceBook && (
                  <span className="modal-pill">
                    <SourceBookLinks
                      sourceBook={feat.SourceBook}
                      sourcePurchaseUrl={feat.SourcePurchaseURL}
                      linkClassName="modal-pill-link"
                      showPage={false}
                    />
                  </span>
                )}
                {feat.PFS && <span className="modal-pill">{feat.PFS}</span>}
                {feat.IsStandardAncestryFeat && <span className="modal-pill">Standard ancestry</span>}
              </div>

              {feat.AonUrl && (
                <a className="modal-link" href={feat.AonUrl} target="_blank" rel="noreferrer">
                  Open AoN <ExternalLink size={13} />
                </a>
              )}

              <div className="modal-action-row">
                <button
                  type="button"
                  className="modal-small-button"
                  onClick={() => window.open(featStatCardLink(feat.FeatId), `feat-stat-card-${feat.FeatId}`, 'popup=yes,width=760,height=980')}
                >
                  <Clipboard size={15} /> Stat card
                </button>
              </div>
            </div>
          </div>

          <ModalDescriptionPanel
            descriptionMD={descriptionMD}
            rawMD={rawMD}
            onPopout={() => setIsMDPopoutOpen(true)}
          />
        </div>

        <div className="modal-section">
          <h3>Feat Details</h3>
          <div className="modal-stat-grid">
            {['Level','FeatType','Rarity','PFS','SourceBook','SourcePage'].map((key) => (
              <div key={key} className="modal-stat">
                <span className="modal-stat-label">{key}</span>
                <span className="modal-stat-value">{renderModalValue(key, feat[key], feat) || '-'}</span>
              </div>
            ))}
          </div>
        </div>

        <ModalAllFieldsSection title="All Feat Fields" normalFields={normalFields} record={feat} />
        <ModalMdSection rawMD={bodyMD} onPopout={() => setIsMDPopoutOpen(true)} />
        <ModalRawFieldsSection rawFields={rawFields} />

        <ModalPopouts
          rawMD={rawMD}
          isMDPopoutOpen={isMDPopoutOpen}
          onCloseMD={() => setIsMDPopoutOpen(false)}
          imageUrl={imageUrl}
          imageAlt={feat.Name}
          isImagePopoutOpen={isImagePopoutOpen}
          onCloseImage={() => setIsImagePopoutOpen(false)}
        />
      </div>
    </div>
  );
}

function EquipmentDirectPage({ equipmentId, onNavigate }) {
  const [name, setName] = useState('');
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');
      setSvg('');
      try {
        const res = await fetchApi(`/api/equipment/${equipmentId}`);
        if (res.status === 404) throw new Error('Equipment not found');
        if (!res.ok) throw new Error(await readApiError(res));
        const item = await res.json();
        if (!cancelled) setName(item.Name || '');
        const imageUrl = String(item.ImageUrl || '').replace('/image/thumb', '/image');
        let artFile = null;
        if (imageUrl) {
          const artRes = await fetch(imageUrl, { credentials: 'include' });
          if (artRes.ok) {
            const blob = await artRes.blob();
            if (blob.size) artFile = new File([blob], 'item-art', { type: blob.type || 'image/png' });
          }
        }
        const file = await buildPf2EquipmentStatCardSvg(item, artFile);
        const markup = await file.text();
        if (!cancelled) setSvg(markup);
      } catch (err) {
        if (!cancelled) setError(err.message || String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [equipmentId]);

  return (
    <div className="app monsterDirectPage">
      <header className="topbar">
        <div>
          <h1>{name || 'Equipment'}</h1>
          <p>Item card</p>
        </div>
        <NavBar currentPage="equipment-item" onNavigate={onNavigate} />
      </header>

      <main className="pf2-card2-page">
        {loading && <p className="pf2-card2-status">Loading...</p>}
        {error && <p className="pf2-card2-status">{error}</p>}
        {svg && <div className="pf2-card2-sheet" dangerouslySetInnerHTML={{ __html: svg }} />}
      </main>
    </div>
  );
}

function EquipmentModal({ item, onClose, onArtUploaded }) {
  const { artCanUpload } = useArt();
  const [isMDPopoutOpen, setIsMDPopoutOpen] = useState(false);
  const [isImagePopoutOpen, setIsImagePopoutOpen] = useState(false);
  const [isArtUploadOpen, setIsArtUploadOpen] = useState(false);
  const modalRef = useRef(null);
  const { rawMD, normalFields, rawFields } = splitEntityFields(item);
  const { descriptionMD, bodyMD } = useMemo(() => {
    const description = extractMarkdownDescriptionFeatsEquipSpells(rawMD);
    return {
      descriptionMD: description,
      bodyMD: description ? extractMarkdownRemainderFeatsEquipSpells(rawMD) : rawMD
    };
  }, [rawMD]);
  const imageUrl = getCaseInsensitiveField(item, 'ImageUrl') ?? '';
  const canUploadArt = artCanUpload && isUserGeneratedEquipment(item);

  useEffect(() => {
    setIsMDPopoutOpen(false);
    setIsImagePopoutOpen(false);
    setIsArtUploadOpen(false);
    modalRef.current?.scrollTo(0, 0);
  }, [item.EquipmentId]);

  useModalEscape({
    onClose,
    isMDPopoutOpen,
    setIsMDPopoutOpen,
    isImagePopoutOpen,
    setIsImagePopoutOpen,
    isArtUploadOpen,
    setIsArtUploadOpen
  });

  async function uploadItemArt(imageDataUrl) {
    const userEquipmentId = Math.abs(Number(item.EquipmentId));
    if (!userEquipmentId) throw new Error('Could not determine custom item id.');

    const res = await fetchApi(`/api/user-equipment/${userEquipmentId}/image`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl })
    });
    if (!res.ok) throw new Error(await readApiError(res));
    const data = await res.json();
    const nextUrl = cacheBustImageUrl(data.imageUrl || `/api/user-equipment/${userEquipmentId}/image/thumb`);
    onArtUploaded?.(nextUrl);
    setIsArtUploadOpen(false);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="monster-modal" ref={modalRef} onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>×</button>

        <div className="modal-top-row">
          <div className="modal-header">
            <ModalArt
              imageUrl={imageUrl}
              alt={item.Name}
              fallbackIcon={<Package />}
              onImageOpen={() => setIsImagePopoutOpen(true)}
              canUpload={canUploadArt}
              canReplace={canUploadArt}
              onEmptyClick={() => setIsArtUploadOpen(true)}
            />

            <div>
              <h2 className="modal-title">{item.Name}</h2>
              <div className="modal-subtitle">
                Level {item.Level ?? '?'} · {item.EquipmentType || '-'} · {item.Rarity || '-'}
              </div>

              <div className="modal-pill-row">
                {item.Traits && <span className="modal-pill">{item.Traits}</span>}
                {item.ItemCategory && <span className="modal-pill">{item.ItemCategory}</span>}
                {item.ItemSubcategory && <span className="modal-pill">{item.ItemSubcategory}</span>}
                {item.SourceBook && (
                  <span className="modal-pill">
                    <SourceBookLinks
                      sourceBook={item.SourceBook}
                      sourcePurchaseUrl={item.SourcePurchaseURL}
                      linkClassName="modal-pill-link"
                      showPage={false}
                    />
                  </span>
                )}
              </div>

              {item.AonUrl && (
                <a className="modal-link" href={item.AonUrl} target="_blank" rel="noreferrer">
                  Open AoN <ExternalLink size={13} />
                </a>
              )}

              <div className="modal-action-row">
                <button
                  type="button"
                  className="modal-small-button"
                  onClick={() => window.open(equipmentStatCardLink(item.EquipmentId), `equipment-stat-card-${item.EquipmentId}`, 'popup=yes,width=760,height=980')}
                >
                  <Clipboard size={15} /> Stat card
                </button>
              </div>
            </div>
          </div>

          <ModalDescriptionPanel
            descriptionMD={descriptionMD}
            rawMD={rawMD}
            onPopout={() => setIsMDPopoutOpen(true)}
          />
        </div>

        <div className="modal-section">
          <h3>Item Details</h3>
          <div className="modal-stat-grid">
            {['PriceText','BulkText','WeaponCategory','WeaponGroup','Damage','ArmorCategory','AC','Hardness','HP','PFS','SourceBook','SourcePage'].map((key) => (
              <div key={key} className="modal-stat">
                <span className="modal-stat-label">{key}</span>
                <span className="modal-stat-value">{renderModalValue(key, item[key], item) || '-'}</span>
              </div>
            ))}
          </div>
        </div>

        <ModalAllFieldsSection title="All Equipment Fields" normalFields={normalFields} record={item} />
        <ModalMdSection rawMD={bodyMD} onPopout={() => setIsMDPopoutOpen(true)} />
        <ModalRawFieldsSection rawFields={rawFields} />

        <ModalPopouts
          rawMD={rawMD}
          isMDPopoutOpen={isMDPopoutOpen}
          onCloseMD={() => setIsMDPopoutOpen(false)}
          imageUrl={imageUrl}
          imageAlt={item.Name}
          isImagePopoutOpen={isImagePopoutOpen}
          onCloseImage={() => setIsImagePopoutOpen(false)}
        />

        {isArtUploadOpen && (
          <ArtUploadModal
            monsterName={item.Name}
            replacing={Boolean(imageUrl)}
            onClose={() => setIsArtUploadOpen(false)}
            onUpload={uploadItemArt}
          />
        )}
      </div>
    </div>
  );
}


createRoot(document.getElementById('root')).render(<App />);
