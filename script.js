/**
 * Lyra — Cultural Synthesis
 * FastAPI translate endpoint integration
 */

function getApiBase() {
  return (localStorage.getItem('lyra_api_base') || '').trim().replace(/\/+$/, '');
}

function requireBackend() {
  if (getApiBase()) return true;
  setActiveSection('settings');
  const input = document.getElementById('api-base-url-input');
  input.scrollIntoView({ block: 'center' });
  input.focus();
  return false;
}

function setApiBase(url) {
  const cleaned = url.trim().replace(/\/$/, '');
  localStorage.setItem('lyra_api_base', cleaned);
}

// Bu 4 sabiti artık fonksiyon çağrısına çeviriyoruz, her istekte güncel URL okunacak
function getApiUrl() { return `${getApiBase()}/translate`; }
function getTravelerTranslationUrl() { return `${getApiBase()}/traveler/translation`; }
function getTravelerAnalyzeUrl() { return `${getApiBase()}/traveler/analyze`; }
function getTravelerExpandUrl() { return `${getApiBase()}/traveler/expand`; }
function getTravelerHistoryUrl() { return `${getApiBase()}/traveler/history`; }

const LANGUAGE_SUGGESTIONS = [
  'Japanese (Business)',
  'French (Casual)',
  'Arabic (Formal)',
  'English (Professional)',
  'Turkish',
  'German (Formal)',
  'Spanish (Casual)',
  'Korean (Business)',
  'Chinese (Simplified)',
  'Italian',
  'Portuguese (Brazil)',
  'Russian (Formal)',
  'Hindi',
  'Dutch',
  'Swedish',
];

const PERSONA_SUGGESTIONS = [
  'Diplomatic',
  'Direct',
  'Poetic',
  'Professional',
  'Casual',
  'Academic',
  'Empathetic',
  'Humorous',
  'Persuasive',
  'Concise',
  'Storytelling',
  'Technical',
];

const DEFAULT_LANGUAGE = 'Japanese (Business)';
const DEFAULT_PERSONA = 'Diplomatic';

/** @type {HTMLElement | null} */
let activeAutocomplete = null;

/** @type {{ id: string; source: string; targetLanguage: string; persona: string; output: string; coreMeaning?: string; valence?: string; speechAct?: string; timestamp: number }[]} */
const sessionHistory = [];

/** @type {any | null} */
let lastEnginePayload = null;

/** Traveler mode state */
let travelerCurrentImage = null;  // Compressed Blob or fallback data URL
let travelerCurrentImagePreviewUrl = '';
let travelerCurrentTranslation = '';
let travelerTranslationController = null;
let travelerHistory = [];  // Cache from /traveler/history
let mainSelectedDocument = null;

function handleMainDocumentSelect(file) {
  if (!file || file.type !== 'application/pdf') {
    alert('Please select a valid PDF file.');
    return;
  }
  mainSelectedDocument = file;
  
  ['source-text', 'source-text-mobile'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.value = `[📄 PDF Document Attached: ${file.name}]\n\nClick 'Synthesize' to extract and translate this document.`;
      el.readOnly = true;
      el.classList.add('text-primary', 'opacity-80');
    }
  });

  document.getElementById('main-attach-btn')?.classList.add('hidden');
  document.getElementById('main-attach-btn-mobile')?.classList.add('hidden');
  document.getElementById('main-clear-doc-btn')?.classList.remove('hidden');
  document.getElementById('main-clear-doc-btn-mobile')?.classList.remove('hidden');
}

function clearMainDocument() {
  mainSelectedDocument = null;
  ['source-text', 'source-text-mobile'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.value = '';
      el.readOnly = false;
      el.classList.remove('text-primary', 'opacity-80');
    }
  });
  
  const fileInput = document.getElementById('main-doc-upload');
  if (fileInput) fileInput.value = '';

  document.getElementById('main-attach-btn')?.classList.remove('hidden');
  document.getElementById('main-attach-btn-mobile')?.classList.remove('hidden');
  document.getElementById('main-clear-doc-btn')?.classList.add('hidden');
  document.getElementById('main-clear-doc-btn-mobile')?.classList.add('hidden');
}
const TRAVELER_IMAGE_MAX_DIMENSION = 1600;
const TRAVELER_IMAGE_QUALITY = 0.86;

function clearTravelerPreviewUrl() {
  if (travelerCurrentImagePreviewUrl) {
    URL.revokeObjectURL(travelerCurrentImagePreviewUrl);
    travelerCurrentImagePreviewUrl = '';
  }
}

function resetTravelerFlow() {
  travelerTranslationController?.abort();
  travelerTranslationController = null;
  document.getElementById('image-preview-container')?.classList.remove('is-scanning');
  resetTravelerExpansion();
  travelerCurrentTranslation = '';
  document.getElementById('traveler-barcode').value = '';

  const applyBtn = document.getElementById('apply-translation-btn');
  const translationCard = document.getElementById('traveler-translation-card');
  const translationText = document.getElementById('traveler-translation');
  const discoverBtn = document.getElementById('discover-context-btn');
  const resultsDiv = document.getElementById('traveler-results');
  const safetyBanner = document.getElementById('safety-flag-banner');
  const ttsControls = document.getElementById('tts-controls');

  if (applyBtn) {
    applyBtn.classList.add('hidden');
    applyBtn.disabled = true;
    setTravelerButtonLabel(applyBtn, 'Apply Quick Translation');
  }
  if (translationCard) translationCard.classList.add('hidden');
  if (translationText) translationText.textContent = '';
  if (discoverBtn) {
    discoverBtn.classList.add('hidden');
    discoverBtn.disabled = true;
    setTravelerButtonLabel(discoverBtn, 'Discover Context');
  }
  if (resultsDiv) resultsDiv.classList.add('hidden');
  if (safetyBanner) safetyBanner.classList.add('hidden');
  if (ttsControls) ttsControls.classList.add('hidden');
}

function setTravelerButtonLabel(button, label) {
  if (!button) return;
  const textSpan = button.querySelector('span:last-child');
  if (textSpan) {
    textSpan.textContent = label;
  } else {
    button.textContent = label;
  }
}

// Model output stays text, including any embedded HTML.
function cleanXploreText(text) {
  return text.replace(/^(?:#{1,6}\s+|>\s+)/gm, '')
    .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, (_, stars, underscores) => stars || underscores)
    .replace(/^\s*[*+-]\s+/gm, '• ').trim();
}

function renderXploreText(container, text) {
  container.replaceChildren();
  let list;
  for (const raw of cleanXploreText(text).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = line.startsWith('• ');
    if (bullet && !list) {
      list = document.createElement('ul');
      list.className = 'list-disc pl-5 space-y-2';
      container.append(list);
    }
    if (!bullet) list = null;
    const row = document.createElement(bullet ? 'li' : 'p');
    const value = bullet ? line.slice(2) : line;
    const label = bullet && value.match(/^[^:]{1,42}:\s+/);
    if (label) {
      const strong = document.createElement('strong');
      strong.textContent = label[0];
      row.append(strong);
    }
    row.append(value.slice(label ? label[0].length : 0), '\n');
    (list || container).append(row);
  }
}

function getTravelerTranslationDisplayText() {
  if (!travelerCurrentTranslation) return 'Quick Translation failed. Retry or use Discover Context.';
  if (travelerCurrentTranslation === 'NO_TEXT_FOUND') {
    return 'No readable text found. Use Discover Context to identify the scene.';
  }
  return travelerCurrentTranslation;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Failed to read image blob'));
    reader.readAsDataURL(blob);
  });
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Failed to load image for compression'));
    image.src = url;
  });
}

async function compressTravelerImage(file) {
  const objectUrl = URL.createObjectURL(file);

  try {
    const image = await loadImage(objectUrl);
    const scale = Math.min(
      1,
      TRAVELER_IMAGE_MAX_DIMENSION / Math.max(image.width || 1, image.height || 1)
    );
    const width = Math.max(1, Math.round((image.width || 1) * scale));
    const height = Math.max(1, Math.round((image.height || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas context unavailable');
    }

    context.drawImage(image, 0, 0, width, height);

    const compressedBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Canvas compression failed'));
          }
        },
        'image/jpeg',
        TRAVELER_IMAGE_QUALITY
      );
    });

    return compressedBlob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** App state for section + settings */
const appState = {
  activeSection: 'translate',
  uiLanguage: 'en',
  theme: 'cosmic',
  effectsEnabled: true,
  dynamicBackground: true,
};

const UI_COPY = {
  en: {
    brand: { tagline: 'Cultural Synthesis' },
    nav: { translate: 'Translate', history: 'History', settings: 'Settings', engine: 'Engine' },
    label: {
      targetContext: 'Target Context',
      nuanceProfile: 'Nuance Profile',
      originalConcept: 'Original Concept',
      synthesizedOutput: 'Synthesized Output',
      autoDetect: 'Auto-Detect',
    },
    placeholder: {
      language: 'Type a language...',
      persona: 'Type a persona...',
      source: 'Enter text or drop a document here to begin cultural synthesis...',
    },
    action: { synthesize: 'Synthesize', loading: 'Loading...', copy: 'Copy to clipboard' },
    status: {
      awaiting: 'Awaiting input for synthesis...',
      emptySource: 'Enter source text to begin synthesis.',
      failed: 'Translation failed. Check the console for details.',
    },
    history: {
      subtitle: 'Session-only timeline of your recent syntheses.',
      clear: 'Clear Session',
      empty: 'No history yet. Run a synthesis to start building this session\'s timeline.',
      output: 'Output',
    },
    settings: {
      subtitle: 'Tune Lyra\'s mood, motion, and interface language.',
      APItitle: 'API Base URL',
      APIdesc: 'The localtunnel address changes every time your Kaggle notebook restarts — paste the new address here.',
      APISave: 'Save',
      themeTitle: 'Theme',
      themeDesc: 'Choose the color universe for gradients and accents.',
      effectsTitle: 'Effects',
      effectsDesc: 'Control motion and glow for focus-friendly sessions.',
      dynamicLights: 'Dynamic Lights',
      dynamicLightsDesc: 'Toggle the rotating aurora rings.',
      dynamicBackground: 'Dynamic Background',
      dynamicBackgroundDesc: 'When off, freezes the current video frame.',
      languageTitle: 'Interface Language',
      languageDesc: 'Affects interface labels, not synthesized text.',
      on: 'ON',
      off: 'OFF',
    },
    theme: {
      cosmic: 'Cosmic',
      cosmicDesc: 'Default Lyra palette',
      aurora: 'Aurora',
      auroraDesc: 'Cool green & cyan',
      rose: 'Rose Nebula',
      roseDesc: 'Warm, storytelling',
    },
    engine: {
      subtitle: 'Peek into Lyra\'s Stage 1 brain for your latest synthesis.',
      empty: 'No engine data yet. Run a synthesis to inspect its semantic anatomy.',
      coreMeaning: 'Core Meaning',
      coreMeaningDesc: 'Neutral semantic backbone',
      valence: 'Valence',
      speechAct: 'Speech Act',
      noCore: 'No core meaning available for this run.',
      noSpeechAct: 'Unspecified speech act',
      noEntities: 'No salient named entities were highlighted for this utterance.',
    },
  },
  fr: {
    brand: { tagline: 'Synthèse Culturelle' },
    nav: { translate: 'Traduire', history: 'Historique', settings: 'Paramètres', engine: 'Moteur' },
    label: {
      targetContext: 'Contexte Cible',
      nuanceProfile: 'Profil de Nuance',
      originalConcept: 'Concept Original',
      synthesizedOutput: 'Sortie Synthétisée',
      autoDetect: 'Détection Automatique',
    },
    placeholder: {
      language: 'Entrez une langue...',
      persona: 'Entrez un persona...',
      source: 'Entrez du texte ou déposez un document ici pour commencer la synthèse culturelle...',
    },
    action: { synthesize: 'Synthétiser', loading: 'Chargement...', copy: 'Copier dans le presse-papiers' },
    status: {
      awaiting: 'En attente d\'entrée pour la synthèse...',
      emptySource: 'Entrez le texte source pour commencer la synthèse.',
      failed: 'La traduction a échoué. Vérifiez la console pour plus de détails.',
    },
    history: {
      subtitle: 'Chronologie de session de vos synthèses récentes.',
      clear: 'Effacer la Session',
      empty: 'Aucun historique pour le moment. Exécutez une synthèse pour commencer à construire la chronologie de cette session.',
      output: 'Sortie',
    },
    settings: {
      subtitle: 'Ajustez l\'humeur, le mouvement et la langue de l\'interface de Lyra.',
      APItitle: 'URL de Base de l\'API',
      APIdesc: 'L\'adresse de localtunnel change à chaque redémarrage de votre notebook Kaggle — collez la nouvelle adresse ici.',
      APISave: 'Enregistrer',
      themeTitle: 'Thème',
      themeDesc: 'Choisissez l\'univers de couleurs pour les dégradés et les accents.',
      effectsTitle: 'Effets',
      effectsDesc: 'Contrôlez le mouvement et la lueur pour des sessions favorables à la concentration.',
      dynamicLights: 'Lumières Dynamiques',
      dynamicLightsDesc: 'Activez/désactivez les anneaux d\'aurore rotatifs.',
      dynamicBackground: 'Arrière-plan Dynamique',
      dynamicBackgroundDesc: 'Lorsqu\'il est désactivé, fige l\'image vidéo actuelle.',
      languageTitle: 'Langue de l\'Interface',
      languageDesc: 'Affecte les étiquettes de l\'interface, pas le texte synthétisé.',
      on: 'ACTIVÉ',
      off: 'DÉSACTIVÉ',
    },
    theme: {
      cosmic: 'Cosmique',
      cosmicDesc: 'Palette par défaut de Lyra',
      aurora: 'Aurore',
      auroraDesc: 'Vert et cyan froids',
      rose: 'Nébuleuse Rose',
      roseDesc: 'Chaud, narratif',
    },
    engine: {
      subtitle: 'Jetez un œil au cerveau de Lyra de l\'étape 1 pour votre dernière synthèse.',
      empty: 'Aucune donnée moteur pour le moment. Exécutez une synthèse pour inspecter son anatomie sémantique.',
      coreMeaning: 'Signification Centrale',
      coreMeaningDesc: 'Colonne vertébrale sémantique neutre',
      valence: 'Valence',
      speechAct: 'Acte de Parole',
      noCore: 'Aucune signification centrale disponible pour cette exécution.',
      noSpeechAct: 'Acte de parole non spécifié',
      noEntities: 'Aucune entité nommée saillante n\'a été mise en évidence pour cette expression.',
    },
  },
  tr: {
    brand: { tagline: 'Kültürel Sentez' },
    nav: { translate: 'Çeviri', history: 'Geçmiş', settings: 'Ayarlar', engine: 'Motor' },
    label: {
      targetContext: 'Hedef Bağlam',
      nuanceProfile: 'Nüans Profili',
      originalConcept: 'Orijinal Konsept',
      synthesizedOutput: 'Sentetik Çıktı',
      autoDetect: 'Otomatik Algıla',
    },
    placeholder: {
      language: 'Bir dil yazın...',
      persona: 'Bir persona yazın...',
      source: 'Kültürel sentez için metin girin veya belge bırakın...',
    },
    action: { synthesize: 'Sentezle', loading: 'Yükleniyor...', copy: 'Panoya kopyala' },
    status: {
      awaiting: 'Sentez için giriş bekleniyor...',
      emptySource: 'Başlamak için kaynak metin girin.',
      failed: 'Çeviri başarısız. Konsolu kontrol edin.',
    },
    history: {
      subtitle: 'Bu oturumdaki son sentezlerinizin zaman çizelgesi.',
      clear: 'Oturumu Temizle',
      empty: 'Henüz geçmiş yok. Bu oturumun zaman çizelgesini oluşturmak için bir sentez çalıştırın.',
      output: 'Çıktı',
    },
    settings: {
      subtitle: 'Lyra\'nın ruh halini, hareketini ve arayüz dilini ayarlayın.',
      APItitle: 'API Bağlantısı',
      APIdesc: 'Localtunnel adresi, Kaggle notebook her yeniden başlatıldığında değişir — yeni adresi buraya yapıştırın.',
      APISave: 'Kaydet',
      themeTitle: 'Tema',
      themeDesc: 'Gradyanlar ve vurgular için renk evrenini seçin.',
      effectsTitle: 'Efektler',
      effectsDesc: 'Odaklanma için hareket ve parıltıyı kontrol edin.',
      dynamicLights: 'Dinamik Işıklar',
      dynamicLightsDesc: 'Dönen aurora halkalarını aç/kapat.',
      dynamicBackground: 'Dinamik Arka Plan',
      dynamicBackgroundDesc: 'Kapalıyken mevcut video karesi dondurulur.',
      languageTitle: 'Arayüz Dili',
      languageDesc: 'Arayüz etiketlerini etkiler, sentez metnini değil.',
      on: 'AÇ',
      off: 'KAP',
    },
    theme: {
      cosmic: 'Kozmik',
      cosmicDesc: 'Varsayılan Lyra paleti',
      aurora: 'Aurora',
      auroraDesc: 'Serin yeşil ve camgöbeği',
      rose: 'Gül Nebulası',
      roseDesc: 'Sıcak, hikaye anlatımı',
    },
    engine: {
      subtitle: 'Son senteziniz için Lyra\'nın Aşama 1 beynine göz atın.',
      empty: 'Henüz motor verisi yok. Anlamsal anatomisini incelemek için bir sentez çalıştırın.',
      coreMeaning: 'Çekirdek Anlam',
      coreMeaningDesc: 'Nötr anlamsal omurga',
      valence: 'Duygu Tonu',
      speechAct: 'Sözcelem',
      noCore: 'Bu çalıştırma için çekirdek anlam mevcut değil.',
      noSpeechAct: 'Belirtilmemiş sözcelem',
      noEntities: 'Bu ifade için belirgin varlık vurgulanmadı.',
    },
  },
};

function t(key) {
  const parts = key.split('.');
  let value = UI_COPY[appState.uiLanguage] || UI_COPY.en;
  for (const part of parts) {
    value = value?.[part];
  }
  if (value === undefined) {
    let fallback = UI_COPY.en;
    for (const part of parts) {
      fallback = fallback?.[part];
    }
    return fallback ?? key;
  }
  return value;
}

/** Sync paired desktop/mobile form fields */
function syncField(primaryId, mirrorId) {
  const primary = document.getElementById(primaryId);
  const mirror = document.getElementById(mirrorId);
  if (!primary || !mirror) return;

  const sync = (source, target) => {
    if (target.value !== source.value) {
      target.value = source.value;
    }
  };

  primary.addEventListener('input', () => sync(primary, mirror));
  mirror.addEventListener('input', () => sync(mirror, primary));
  primary.addEventListener('change', () => sync(primary, mirror));
  mirror.addEventListener('change', () => sync(mirror, primary));
}

function getFieldValue(primaryId, mirrorId) {
  const primary = document.getElementById(primaryId);
  const mirror = document.getElementById(mirrorId);
  const desktop = window.matchMedia('(min-width: 768px)').matches;
  const active = desktop ? primary : mirror || primary;
  return active?.value.trim() ?? primary?.value.trim() ?? '';
}

function getOutputElements() {
  return [
    document.getElementById('output-content'),
    document.getElementById('output-content-mobile'),
  ].filter(Boolean);
}

function initAutocomplete(inputId, listId, suggestions) {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  if (!input || !list) return;

  let highlightedIndex = -1;

  const renderSuggestions = (query) => {
    const normalized = query.trim().toLowerCase();
    const filtered = normalized
      ? suggestions.filter((item) => item.toLowerCase().includes(normalized))
      : suggestions;

    list.innerHTML = '';

    if (filtered.length === 0) {
      list.classList.add('hidden');
      highlightedIndex = -1;
      return;
    }

    filtered.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'autocomplete-item';
      li.setAttribute('role', 'option');
      li.dataset.value = item;
      li.textContent = item;

      if (index === highlightedIndex) {
        li.classList.add('is-highlighted');
      }

      li.addEventListener('mousedown', (event) => {
        event.preventDefault();
        input.value = item;
        closeAutocomplete(list);
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });

      list.appendChild(li);
    });

    list.classList.remove('hidden');
    activeAutocomplete = list;
  };

  const closeAutocomplete = (targetList) => {
    targetList.classList.add('hidden');
    highlightedIndex = -1;
    if (activeAutocomplete === targetList) {
      activeAutocomplete = null;
    }
  };

  const highlightItem = (items) => {
    items.forEach((item, index) => {
      item.classList.toggle('is-highlighted', index === highlightedIndex);
    });
  };

  input.addEventListener('input', () => {
    renderSuggestions(input.value);
  });

  input.addEventListener('focus', () => {
    renderSuggestions(input.value);
  });

  input.addEventListener('blur', () => {
    setTimeout(() => closeAutocomplete(list), 150);
  });

  input.addEventListener('keydown', (event) => {
    const items = list.querySelectorAll('.autocomplete-item');
    if (list.classList.contains('hidden') || items.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      highlightedIndex = (highlightedIndex + 1) % items.length;
      highlightItem(items);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      highlightedIndex = highlightedIndex <= 0 ? items.length - 1 : highlightedIndex - 1;
      highlightItem(items);
    } else if (event.key === 'Enter' && highlightedIndex >= 0) {
      event.preventDefault();
      input.value = items[highlightedIndex].dataset.value ?? '';
      closeAutocomplete(list);
    } else if (event.key === 'Escape') {
      closeAutocomplete(list);
    }
  });
}

function setLoading(isLoading) {
  const buttons = [
    document.getElementById('synthesize-btn'),
    document.getElementById('synthesize-btn-mobile'),
  ].filter(Boolean);
  const label = document.getElementById('synthesize-label');
  const progressLines = [
    document.getElementById('progress-line'),
    document.getElementById('progress-line-mobile'),
  ].filter(Boolean);

  buttons.forEach((button) => {
    button.disabled = isLoading;
    button.classList.toggle('opacity-60', isLoading);
    button.classList.toggle('pointer-events-none', isLoading);
    button.classList.toggle('is-loading', isLoading);
  });

  if (label) {
    label.textContent = isLoading ? t('action.loading') : t('action.synthesize');
  }

  progressLines.forEach((line) => {
    line.style.width = isLoading ? '100%' : '0';
  });
}

function renderOutput(text, { isPlaceholder = false } = {}) {
  const outputs = getOutputElements();
  if (outputs.length === 0) return;

  outputs.forEach((output) => {
    const isMobile = output.id === 'output-content-mobile';

    if (isPlaceholder) {
      output.innerHTML = `
        <div class="text-center ${isMobile ? 'py-6' : 'py-8'}">
          <span class="material-symbols-outlined ${isMobile ? 'text-[40px] mb-3' : 'text-[48px] mb-4'} text-white/15 block">translate</span>
          <p class="font-body-md text-outline ${isMobile ? 'text-sm' : ''}">${text}</p>
        </div>`;
      output.className = isMobile
        ? 'flex-1 flex flex-col justify-center z-10 overflow-y-auto opacity-60'
        : 'flex-grow flex flex-col justify-center min-h-0 relative z-10 overflow-y-auto opacity-60';
      return;
    }

    output.className = isMobile
      ? 'flex-1 flex flex-col justify-center z-10 overflow-y-auto font-headline-md text-headline-md text-on-surface tracking-tight leading-snug whitespace-pre-wrap text-left'
      : 'flex-grow flex flex-col justify-center min-h-0 relative z-10 overflow-y-auto font-headline-lg text-headline-lg text-on-surface tracking-tight leading-tight whitespace-pre-wrap text-left';
    output.textContent = text;
  });
}

async function synthesize() {
  if (!requireBackend()) return;
  const text = getFieldValue('source-text', 'source-text-mobile');
  const language = getFieldValue('target-language', 'target-language-mobile') || DEFAULT_LANGUAGE;
  const style = getFieldValue('persona', 'persona-mobile') || DEFAULT_PERSONA;

  if (!text && !mainSelectedDocument) {
    renderOutput(t('status.emptySource'), { isPlaceholder: true });
    return;
  }

  setLoading(true);

  try {
    let response;

    if (mainSelectedDocument) {
      const formData = new FormData();
      formData.append('file', mainSelectedDocument);
      formData.append('target_language', language);
      formData.append('persona', style);

      response = await fetch(`${getApiBase()}/translate/document`, {
        method: 'POST',
        headers: { 'Bypass-Tunnel-Reminder': 'true' },
        body: formData
      });
    }

    else {
      response = await fetch(getApiUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Bypass-Tunnel-Reminder': 'true',
        },
        body: JSON.stringify({
          text,
          target_language: language,
          persona: style,
        }),
      });
    }

    const rawBody = await response.text();

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${rawBody || response.statusText}`);
    }

    let data;
    try {
      data = JSON.parse(rawBody);
    } catch {
      throw new Error(`Invalid JSON response: ${rawBody.slice(0, 120)}`);
    }

    if (!data.final_translation) {
      throw new Error(`Response missing final_translation: ${rawBody.slice(0, 200)}`);
    }

    renderOutput(data.final_translation);

    // Persist engine + history for this session
    lastEnginePayload = data;
    try {
      const item = {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        source: mainSelectedDocument ? `[PDF Document: ${mainSelectedDocument.name}]` : text,
        targetLanguage: language,
        persona: style,
        output: data.final_translation,
        coreMeaning: data.extracted_data?.core_meaning ?? '',
        valence: data.extracted_data?.valence ?? '',
        speechAct: data.extracted_data?.speech_act ?? '',
        timestamp: Date.now(),
      };
      sessionHistory.unshift(item);
      renderHistory();
      renderEngine();
    } catch {
      // non-fatal
    }
  } catch (error) {
    console.error('[Lyra] Translation failed:', error);
    renderOutput(t('status.failed'), { isPlaceholder: true });
  } finally {
    setLoading(false);
  }
}

async function copyOutputText() {
  const outputs = getOutputElements();
  const output = outputs.find((el) => el.textContent?.trim()) || outputs[0];
  if (!output) return;

  const text = output.textContent?.trim();
  if (!text) return;

  const blockedMessages = [t('status.awaiting'), t('status.emptySource'), t('status.failed')];
  if (blockedMessages.some((message) => text.includes(message))) return;

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }

    const fallback = document.createElement('textarea');
    fallback.value = text;
    fallback.setAttribute('readonly', '');
    fallback.style.position = 'fixed';
    fallback.style.opacity = '0';
    fallback.style.pointerEvents = 'none';
    fallback.style.left = '-9999px';
    document.body.appendChild(fallback);
    fallback.select();
    fallback.setSelectionRange(0, fallback.value.length);

    const copied = document.execCommand('copy');
    fallback.remove();

    if (!copied) {
      throw new Error('Fallback copy failed');
    }
  } catch (error) {
    console.error('[Lyra] Copy failed:', error);
  }
}

function initCopyButton() {
  ['copy-btn', 'copy-btn-mobile'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', copyOutputText);
  });
}

function formatTime(ts) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatDate(ts) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

function renderHistory() {
  const list = document.getElementById('history-list');
  if (!list) return;

  if (sessionHistory.length === 0) {
    list.innerHTML = `
      <div class="col-span-full flex items-center justify-center py-12 text-outline">
        <div class="text-center max-w-md">
          <span class="material-symbols-outlined text-[40px] mb-3 text-white/15">history</span>
          <p class="font-body-md">${t('history.empty')}</p>
        </div>
      </div>`;
    return;
  }

  list.innerHTML = sessionHistory
    .map((item) => {
      const date = formatDate(item.timestamp);
      const time = formatTime(item.timestamp);
      const snippet =
        item.source.length > 160 ? `${item.source.slice(0, 157)}…` : item.source;

      return `
        <article class="bento-card p-4 flex flex-col gap-3">
          <header class="flex items-center justify-between gap-3">
            <div class="text-xs uppercase tracking-[0.22em] text-outline">
              ${date ? `${date} · ` : ''}${time}
            </div>
            <div class="flex gap-2 text-[11px] uppercase tracking-[0.16em] text-outline">
              <span class="px-2 py-1 rounded-full bg-surface-container-high/50 border border-outline-variant/20">${item.targetLanguage}</span>
              <span class="px-2 py-1 rounded-full bg-surface-container-high/50 border border-outline-variant/20">${item.persona}</span>
            </div>
          </header>
          <div class="text-xs text-outline/80 line-clamp-3">${snippet}</div>
          <div class="border-t border-outline-variant/10 pt-3 mt-1">
            <div class="text-[11px] uppercase tracking-[0.18em] text-primary mb-1">${t('history.output')}</div>
            <p class="text-sm text-on-surface leading-relaxed line-clamp-3">${item.output}</p>
          </div>
        </article>`;
    })
    .join('');
}

function renderEngine() {
  const empty = document.getElementById('engine-empty');
  const container = document.getElementById('engine-content');
  if (!empty || !container) return;

  if (!lastEnginePayload) {
    empty.classList.remove('hidden');
    container.classList.add('hidden');
    return;
  }

  const core = document.getElementById('engine-core-meaning');
  const valenceLabel = document.getElementById('engine-valence-label');
  const valenceBar = document.getElementById('engine-valence-bar');
  const valenceIcon = document.getElementById('engine-valence-icon');
  const speechAct = document.getElementById('engine-speech-act');
  const entities = document.getElementById('engine-entities');

  const extracted = lastEnginePayload.extracted_data || {};

  if (core) {
    core.textContent = extracted.core_meaning || t('engine.noCore');
  }

  if (valenceLabel && valenceBar && valenceIcon) {
    const rawValence = (extracted.valence || '').toString().toLowerCase();
    let label = extracted.valence || 'Neutral';
    let percent = 50;
    let icon = 'mood';

    if (rawValence.includes('positive')) {
      percent = 78;
      icon = 'sentiment_satisfied';
    } else if (rawValence.includes('negative')) {
      percent = 24;
      icon = 'sentiment_dissatisfied';
    } else if (rawValence.includes('mixed')) {
      percent = 55;
      icon = 'sentiment_neutral';
    }

    valenceLabel.textContent = label;
    valenceBar.style.width = `${percent}%`;
    valenceIcon.textContent = icon;
  }

  if (speechAct) {
    speechAct.textContent = extracted.speech_act || t('engine.noSpeechAct');
  }

  if (entities) {
    const entitiesText =
      extracted.entities && extracted.entities !== 'none'
        ? extracted.entities
        : t('engine.noEntities');
    entities.textContent = entitiesText;
  }

  empty.classList.add('hidden');
  container.classList.remove('hidden');
}

function setActiveSection(section) {
  appState.activeSection = section;

  const sections = /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('.app-section')
  );
  sections.forEach((el) => {
    if (!el.id) return;
    const idSection = el.id.replace('section-', '');
    el.classList.toggle('hidden', idSection !== section);
    el.classList.toggle('is-active', idSection === section);
  });

  const navItems = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('.nav-item')
  );
  navItems.forEach((btn) => {
    const btnSection = btn.dataset.section;
    const active = btnSection === section;

    btn.classList.toggle('is-active', active);
    btn.classList.toggle('text-primary', active);
    btn.classList.toggle('font-bold', active);
    btn.classList.toggle('text-outline', !active);
  });

  const mobileItems = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('.mobile-nav-item[data-section]')
  );
  mobileItems.forEach((btn) => {
    const btnSection = btn.dataset.section;
    const label = btn.querySelector('span:last-child');
    const icon = btn.querySelector('.material-symbols-outlined');
    const active = btnSection === section;
    btn.classList.toggle('is-active', active);
    btn.classList.toggle('text-primary', active);
    btn.classList.toggle('text-outline', !active);
    if (label) {
      label.classList.toggle('text-primary', active);
      label.classList.toggle('text-outline', !active);
    }
    if (icon instanceof HTMLElement) {
      icon.style.fontVariationSettings = active ? "'FILL' 1" : "'FILL' 0";
    }
  });

  const translateControls = document.querySelectorAll('.translate-controls');
  const isTranslate = section === 'translate';
  translateControls.forEach((el) => {
    el.classList.toggle('translate-controls--visible', isTranslate);
  });

  const mobileNav = document.getElementById('mobile-bottom-nav');
  const mainCanvas = document.getElementById('main-canvas');
  if (mobileNav) {
    // Keep the mobile bottom nav near the bottom; translate controls will float above it.
    mobileNav.style.bottom = 'calc(12px + env(safe-area-inset-bottom))';
  }
  // Move mobile translate controls above the bottom nav when Translate is active
  const translateControlsMobile = document.getElementById('translate-controls-mobile');
  if (mainCanvas) {
    mainCanvas.classList.toggle('pb-36', !isTranslate);
    mainCanvas.classList.toggle('pb-52', isTranslate);
  }

  syncMobileNavIndicator(section);

  if (section === 'history') {
    renderHistory();
  } else if (section === 'engine') {
    renderEngine();
  }
}

function syncMobileNavIndicator(section) {
  const mobileNav = document.getElementById('mobile-bottom-nav');
  const indicator = document.getElementById('mobile-nav-indicator');
  if (!mobileNav || !indicator) return;

  const activeButton = mobileNav.querySelector(`.mobile-nav-item[data-section="${section}"]`);
  if (!(activeButton instanceof HTMLElement)) {
    indicator.style.opacity = '0';
    return;
  }

  const navRect = mobileNav.getBoundingClientRect();
  const buttonRect = activeButton.getBoundingClientRect();
  const insetX = 8;
  const insetY = 6;

  indicator.style.width = `${buttonRect.width + insetX * 2}px`;
  indicator.style.height = `${buttonRect.height + insetY * 2}px`;
  indicator.style.transform = `translate(${buttonRect.left - navRect.left - insetX}px, ${buttonRect.top - navRect.top - insetY}px)`;
  indicator.style.opacity = '1';
}

function applyTheme(theme) {
  appState.theme = theme;
  document.body.dataset.theme = theme;

  document.querySelectorAll('#theme-options .theme-option').forEach((btn) => {
    const isActive = btn.getAttribute('data-theme') === theme;
    btn.classList.toggle('is-active', isActive);
  });
}

function updateToggleThumb(thumbId, enabled) {
  const thumb = document.getElementById(thumbId);
  if (!thumb) return;
  thumb.textContent = enabled ? t('settings.on') : t('settings.off');
  thumb.classList.toggle('is-on', enabled);
}

function applyEffects(enabled) {
  appState.effectsEnabled = enabled;
  document.body.dataset.effects = enabled ? 'on' : 'off';
  updateToggleThumb('effects-toggle-thumb', enabled);
}

function captureBackgroundFrame() {
  const video = document.getElementById('bg-video');
  const gif = document.getElementById('bg-gif');
  const freeze = document.getElementById('bg-freeze');
  const fallback = document.getElementById('bg-fallback');
  if (!freeze) return false;
  // Try video first if it's available (regardless of 'is-active' class)
  try {
    if (video && video.videoWidth > 0) {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        freeze.src = canvas.toDataURL('image/jpeg', 0.9);
        // Ensure the live media is visually deactivated
        try { video.pause(); } catch (e) {}
        video.classList.remove('is-active');
        gif?.classList.remove('is-active');
        freeze.classList.remove('hidden');
        freeze.classList.add('is-active');
        fallback?.classList.add('is-hidden');
        return true;
      }
    }
  } catch (e) {
    // ignore canvas errors
  }

  // Fallback to GIF if available
  if (gif && gif.complete && gif.naturalWidth > 0) {
    freeze.src = gif.src;
    gif.classList.remove('is-active');
    freeze.classList.remove('hidden');
    freeze.classList.add('is-active');
    fallback?.classList.add('is-hidden');
    return true;
  }

  return false;
}

function applyDynamicBackground(enabled) {
  appState.dynamicBackground = enabled;
  const video = document.getElementById('bg-video');
  const gif = document.getElementById('bg-gif');
  const freeze = document.getElementById('bg-freeze');
  const fallback = document.getElementById('bg-fallback');

  updateToggleThumb('background-toggle-thumb', enabled);

  if (!enabled) {
    // Try to freeze the current frame; if not possible, show the fluid fallback
    const froze = captureBackgroundFrame();
    if (!froze) {
      // If no frame could be captured, show animated blobs as gentle fallback
      fallback?.classList.remove('is-hidden');
      // hide any active media
      try { video?.pause(); } catch (e) {}
      video?.classList.remove('is-active');
      gif?.classList.remove('is-active');
      freeze?.classList.remove('is-active');
      freeze?.classList.add('hidden');
    }
    return;
  }

  freeze?.classList.add('hidden');
  freeze?.classList.remove('is-active');

  if (video && !video.error) {
    // Attempt to play the video; if that fails, fall back to GIF or blobs
    video.play().then(() => {
      video.classList.add('is-active');
      fallback?.classList.add('is-hidden');
      gif?.classList.remove('is-active');
    }).catch(() => {
      if (gif && gif.complete && gif.naturalWidth > 0) {
        gif.classList.add('is-active');
        fallback?.classList.add('is-hidden');
      } else {
        fallback?.classList.remove('is-hidden');
      }
    });
  } else if (gif?.complete && gif.naturalWidth > 0) {
    gif.classList.add('is-active');
    fallback?.classList.add('is-hidden');
  } else {
    fallback?.classList.remove('is-hidden');
  }
}

function applyLanguage(lang) {
  if (!(lang in UI_COPY)) lang = 'en';
  appState.uiLanguage = lang;
  document.documentElement.lang = lang;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      el.placeholder = t(key);
    }
  });

  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.title = t(key);
  });

  document.querySelectorAll('.ui-lang-option').forEach((btn) => {
    const isActive = btn.getAttribute('data-lang') === lang;
    btn.classList.toggle('aurora-ring--active', isActive);
    btn.classList.toggle('is-active', isActive);
  });

  updateToggleThumb('effects-toggle-thumb', appState.effectsEnabled);
  updateToggleThumb('background-toggle-thumb', appState.dynamicBackground);

  const synthesizeBtn = document.getElementById('synthesize-btn');
  if (synthesizeBtn && !synthesizeBtn.classList.contains('is-loading')) {
    const label = document.getElementById('synthesize-label');
    if (label) label.textContent = t('action.synthesize');
  }

  renderHistory();
  renderEngine();
}

function initBackground() {
  const fallback = document.getElementById('bg-fallback');
  const video = document.getElementById('bg-video');
  const gif = document.getElementById('bg-gif');

  const activateMedia = (element) => {
    element?.classList.remove('hidden');
    element?.classList.add('is-active');
    fallback?.classList.add('is-hidden');
  };

  if (video) {
    video.addEventListener('canplay', () => activateMedia(video));
    video.addEventListener('error', () => {
      if (gif?.complete && gif.naturalWidth > 0) {
        activateMedia(gif);
      }
    });
    video.load();
  }

  if (gif) {
    gif.addEventListener('load', () => {
      if (!video?.classList.contains('is-active')) {
        activateMedia(gif);
      }
    });
    gif.addEventListener('error', () => {
      gif.style.display = 'none';
    });
  }
}

// ============================================================================
// TRAVELER MODE HANDLERS
// ============================================================================

async function handleImageSelect(file) {
  if (!file) return;

  resetTravelerFlow();

  try {
    const compressedBlob = await compressTravelerImage(file);
    travelerCurrentImage = compressedBlob;
    clearTravelerPreviewUrl();
    travelerCurrentImagePreviewUrl = URL.createObjectURL(compressedBlob);

    const preview = document.getElementById('image-preview');
    const container = document.getElementById('image-preview-container');
    if (preview && container) {
      preview.src = travelerCurrentImagePreviewUrl;
      container.classList.remove('hidden');
    }

    const applyBtn = document.getElementById('apply-translation-btn');
    if (applyBtn) {
      applyBtn.classList.remove('hidden');
      applyBtn.disabled = false;
      setTravelerButtonLabel(applyBtn, 'Apply Quick Translation');
    }
  } catch (error) {
    console.error('[Lyra Traveler] Image compression failed:', error);

    travelerCurrentImage = null;
    clearTravelerPreviewUrl();

    const reader = new FileReader();
    reader.onload = (e) => {
      travelerCurrentImage = e.target.result;
      const preview = document.getElementById('image-preview');
      const container = document.getElementById('image-preview-container');
      if (preview && container) {
        preview.src = travelerCurrentImage;
        container.classList.remove('hidden');
      }

      const applyBtn = document.getElementById('apply-translation-btn');
      if (applyBtn) {
        applyBtn.classList.remove('hidden');
        applyBtn.disabled = false;
        setTravelerButtonLabel(applyBtn, 'Apply Quick Translation');
      }
    };
    reader.readAsDataURL(file);
  }
}

async function getTravelerUploadBlob() {
  if (!travelerCurrentImage) return null;

  if (travelerCurrentImage instanceof Blob) {
    return travelerCurrentImage;
  }

  if (typeof travelerCurrentImage === 'string' && travelerCurrentImage.startsWith('data:')) {
    const arr = travelerCurrentImage.split(',');
    const mimeMatch = arr[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(arr[1]);
    const n = bstr.length;
    const u8arr = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      u8arr[i] = bstr.charCodeAt(i);
    }
    return new Blob([u8arr], { type: mime });
  }

  return null;
}

function tunnelHealthUrl(base) {
  try {
    const url = new URL(base);
    if (url.protocol === 'https:' && /^[a-z0-9-]+\.loca\.lt$/.test(url.hostname) &&
        !url.port && !url.username && !url.password) return url.origin + '/health';
  } catch { /* Invalid API address. */ }
  return '';
}

function updateTunnelLink(id, base) {
  const link = document.getElementById(id);
  const href = tunnelHealthUrl(base);
  link.classList.toggle('hidden', !href);
  if (href) link.href = href;
  return Boolean(href);
}

function setTravelerTranslationLoading(isLoading, failure) {
  const applyBtn = document.getElementById('apply-translation-btn');
  const translationCard = document.getElementById('traveler-translation-card');
  const translationText = document.getElementById('traveler-translation');
  const discoverBtn = document.getElementById('discover-context-btn');

  if (translationCard) translationCard.classList.remove('hidden');
  if (translationText) {
    translationText.textContent = isLoading ? 'Translating...' : failure || getTravelerTranslationDisplayText();
  }
  if (applyBtn) {
    applyBtn.disabled = isLoading;
    setTravelerButtonLabel(applyBtn, isLoading ? 'Translating...' : 'Apply Quick Translation');
  }
  if (discoverBtn) {
    discoverBtn.classList.toggle('hidden', isLoading);
    discoverBtn.disabled = isLoading;
    setTravelerButtonLabel(discoverBtn, 'Discover Context');
  }
}

// Keep photo uploads as ordinary multipart POSTs. Custom headers trigger a
// separate cross-origin OPTIONS request, which a tunnel may reject.
async function checkTranslationRoute(endpoint, parentSignal) {
  if (parentSignal?.aborted) return 'CANCELLED';
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parentSignal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 8000);
  try {
    // FastAPI rejects this before invoking Gemini. Never resend the user's photo.
    const form = new FormData();
    form.append('target_language', 'English');
    const response = await fetch(endpoint + '?probe=no-photo', { method: 'POST', body: form, signal: controller.signal });
    if (response.status === 422) {
      const error = await response.json();
      if (Array.isArray(error.detail) && error.detail.some(item => item.loc?.includes('image'))) return 'upload';
    }
    if (response.status === 404) return 'route';
    return 'HTTP ' + response.status;
  } catch {
    return controller.signal.aborted ? 'TIMEOUT' : 'NETWORK';
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', cancel);
  }
}

// Materialize the complete multipart payload before sending it. Keep the
// browser-generated boundary and avoid streaming a camera-backed File.
async function sendXplorePhoto(endpoint, form, signal) {
  const request = new Response(form);
  const bytes = await request.arrayBuffer();
  const response = await fetch(endpoint + '?source=photo', {
    method: 'POST',
    headers: { 'Content-Type': request.headers.get('content-type') },
    body: bytes,
    signal,
  });
  if (response.status === 422) {
    const data = await response.json().catch(() => null);
    const fields = Array.isArray(data?.detail) ? data.detail.map(d => d.loc?.at(-1))
      .filter(field => ['image', 'target_language', 'mode', 'barcode'].includes(field)) : [];
    throw new Error('Photo form rejected [422]' + (fields.length ? ' — ' + fields.join(', ') : ''));
  }
  return response;
}

// Only Quick Translation retries. Keep the original label resolution for OCR.
// A network failure can occur after delivery, so bound recovery to one attempt.
async function sendQuickTranslation(endpoint, form, signal) {
  try {
    return await sendXplorePhoto(endpoint, form, signal);
  } catch (error) {
    if (signal.aborted || !(error instanceof TypeError)) throw error;
    const diagnosis = await checkTranslationRoute(endpoint, signal);
    if (signal.aborted) throw signal.reason;
    if (diagnosis === 'route') throw new Error('Translation route missing. Check the Kaggle notebook version. [404]');
    if (diagnosis !== 'upload') {
      updateTunnelLink('translation-tunnel-link', endpoint);
      throw new Error('Cannot reach the translation route from this browser. [' + diagnosis + ']');
    }
    const label = document.getElementById('traveler-translation');
    if (label) label.textContent = 'Retrying Quick Translation…';
    try {
      // Let the browser serialize the file instead of reusing the buffered body.
      return await fetch(endpoint + '?source=photo-retry', {
        method: 'POST', body: form, signal,
      });
    } catch (retryError) {
      if (signal.aborted) throw retryError;
      throw new Error('No response to either photo request. The test form reached Kaggle. [PHOTO-RETRY]');
    }
  }
}

async function translateTravelerImage() {
  const blob = await getTravelerUploadBlob();
  if (!blob) return;

  const language = document.getElementById('traveler-language').value?.trim() || 'English';
  const mode = document.getElementById('traveler-mode').value || 'object';

  travelerTranslationController?.abort();
  const controller = new AbortController();
  travelerTranslationController = controller;
  const timeout = setTimeout(() => controller.abort(), 60000);
  travelerCurrentTranslation = '';
  let failure;
  const endpoint = getTravelerTranslationUrl();
  updateTunnelLink('translation-tunnel-link', '');
  setTravelerTranslationLoading(true);

  try {
    if (blob.size > 5 * 1024 * 1024) throw new Error('Choose a photo smaller than 5 MB.');
    const formData = new FormData();
    formData.append('image', blob, 'photo.jpg');
    formData.append('target_language', language);
    formData.append('mode', mode);

    const response = await sendQuickTranslation(endpoint, formData, controller.signal);
    if (response.status === 511) {
      updateTunnelLink('translation-tunnel-link', endpoint);
      throw new Error('LocalTunnel requires verification in this browser. [511]');
    }
    if (response.status === 422) throw new Error('Kaggle rejected the retry form. [422]');
    if (response.status === 404) {
      throw new Error('Translation route missing (404). Check the API Base URL and run the Xplore notebook.');
    }
    if (!response.headers.get('content-type')?.includes('application/json')) {
      updateTunnelLink('translation-tunnel-link', endpoint);
      throw new Error(`Unexpected server response (HTTP ${response.status}). Check the Kaggle tunnel and API Base URL in Settings.`);
    }
    const data = await response.json();
    if (!response.ok || data?.status === 'error') {
      const reason = String(data?.message || data?.detail || '');
      if (response.status === 429 || /429|quota|resource_exhausted/i.test(reason)) {
        throw new Error('Gemini quota or rate limit reached. Check your quota or retry later.');
      }
      if (/API_KEY_INVALID|API key not valid|permission_denied|unauthenticated/i.test(reason)) {
        throw new Error('Gemini access failed. Check GEMINI_API_KEY in Kaggle Secrets.');
      }
      if (/model.*(not found|not supported|unavailable)/i.test(reason)) {
        throw new Error('Gemini model unavailable. Check the model configured in Kaggle.');
      }
      const code = response.ok ? '' : ` (HTTP ${response.status})`;
      throw new Error(`Translation failed${code}. Check the Kaggle translation response or retry.`);
    }
    if (travelerTranslationController !== controller) return;
    if (typeof data?.translation === 'string') {
      travelerCurrentTranslation = data.translation.trim();
    } else if (Array.isArray(data?.translation)) {
      travelerCurrentTranslation = data.translation.map(part =>
        typeof part === 'string' ? part : part?.type === 'text' ? part.text : ''
      ).join('\n').trim();
    }
    travelerCurrentTranslation = cleanXploreText(travelerCurrentTranslation);
    if (!travelerCurrentTranslation) {
      failure = 'No translation returned. Try a closer photo or use Discover Context.';
    }
  } catch (error) {
    if (travelerTranslationController !== controller) return;
    if (controller.signal.aborted) {
      failure = 'Translation timed out. Check that Kaggle is running and retry.';
    } else if (error instanceof TypeError || error instanceof SyntaxError) {
      failure = 'Could not read the translation response. [RESPONSE]';
    } else {
      failure = error.message || 'Translation failed. Please retry.';
    }
  } finally {
    clearTimeout(timeout);
    if (travelerTranslationController === controller) {
      travelerTranslationController = null;
      setTravelerTranslationLoading(false, failure);
    }
  }
}

async function analyzeTravelerImage() {
  const analyzedImage = travelerCurrentImage;
  if (!travelerCurrentImage) return;

  const language = document.getElementById('traveler-language').value?.trim() || 'English';
  const mode = document.getElementById('traveler-mode').value || 'object';
  const analyzeBtn = document.getElementById('discover-context-btn');

  if (!analyzeBtn) return;
  analyzeBtn.disabled = true;
  setTravelerButtonLabel(analyzeBtn, 'Discovering...');

  try {
    const blob = await getTravelerUploadBlob();
    if (!blob) {
      throw new Error('No image available');
    }

    const formData = new FormData();
    formData.append('image', blob, 'photo.jpg');
    formData.append('target_language', language);
    formData.append('mode', mode);

    console.log('[Lyra Traveler] Sending request to:', getTravelerAnalyzeUrl());
    console.log('[Lyra Traveler] FormData:', { language, mode, imageSize: blob?.size });

    const response = await sendXplorePhoto(getTravelerAnalyzeUrl(), formData);

    // Debug: log response status and content type
    console.log('[Lyra Traveler] Response status:', response.status);
    console.log('[Lyra Traveler] Response headers:', {
      'content-type': response.headers.get('content-type'),
      'server': response.headers.get('server'),
    });

    // Check if response is actually JSON
    const contentType = response.headers.get('content-type');
    if (!contentType || !contentType.includes('application/json')) {
      const text = await response.text();
      console.error('[Lyra Traveler] Non-JSON response received:');
      console.error('[Lyra Traveler] Status:', response.status);
      console.error('[Lyra Traveler] First 300 chars:', text.substring(0, 300));
      
      if (response.status === 511) {
        throw new Error('Backend not responding on port 8000. Check Kaggle notebook is running FastAPI on port 8000 and localtunnel is active.');
      }
      throw new Error(`Backend error (HTTP ${response.status}): ${text.substring(0, 100)}`);
    }

    const data = await response.json();

    if (!response.ok || data.status === 'error') {
      throw new Error(data.message || 'Analysis failed');
    }

    if (analyzedImage !== travelerCurrentImage ||
        mode !== document.getElementById('traveler-mode').value ||
        language !== (document.getElementById('traveler-language').value.trim() || 'English')) return;
    if (typeof data.explanation !== 'string' || !data.explanation.trim()) throw new Error('Empty analysis');
    displayTravelerResults(data);
    configureBarcodePanel(mode, language);
    travelerAnalysisContext = { language, mode, explanation: typeof data.explanation === 'string' ? data.explanation : '' };
    await loadTravelerHistory();
  } catch (error) {
    console.error('[Lyra Traveler] Analysis failed:', error);
    alert('Analysis failed: ' + error.message);
  } finally {
    analyzeBtn.disabled = false;
    setTravelerButtonLabel(analyzeBtn, 'Discover Context');
  }
}

function displayTravelerResults(data) {
  resetTravelerExpansion();
  const expandButton = document.getElementById('expand-traveler-btn');
  if (expandButton) expandButton.disabled = !travelerCurrentImage;
  const resultsDiv = document.getElementById('traveler-results');
  const explanationDiv = document.getElementById('traveler-explanation');
  const safetyBanner = document.getElementById('safety-flag-banner');
  const safetyTitle = document.getElementById('safety-flag-title');
  const safetyText = document.getElementById('safety-flag-text');
  const ttsControls = document.getElementById('tts-controls');
  const playBtn = document.getElementById('play-audio-btn');
  const audio = document.getElementById('traveler-audio');

  if (!resultsDiv) return;

  // Show results section
  resultsDiv.classList.remove('hidden');

  // Display explanation
  if (explanationDiv) {
    renderXploreText(explanationDiv, data.explanation);
  }

  // Handle safety flag (be defensive if backend didn't include the field)
  const safetyFlag = (data && data.safety_flag) ? data.safety_flag : 'none';
  if (safetyBanner && safetyFlag !== 'none') {
    safetyBanner.classList.remove('hidden');
    if (safetyTitle) {
      safetyTitle.textContent = safetyFlag === 'urgent' ? '⚠️ Urgent Warning' : '⚠️ Warning';
    }
    if (safetyText) {
      safetyText.textContent = `This item flagged as ${safetyFlag}. Review the explanation carefully.`;
    }
  } else if (safetyBanner) {
    safetyBanner.classList.add('hidden');
  }

  // Handle TTS audio
  if (data.audio_url && ttsControls && audio) {
    ttsControls.classList.remove('hidden');
    audio.src = data.audio_url;
    if (playBtn) {
      playBtn.onclick = () => {
        if (audio.paused) {
          audio.play();
          playBtn.textContent = 'Stop Audio';
        } else {
          audio.pause();
          audio.currentTime = 0;
          playBtn.textContent = 'Play Audio';
        }
      };
    }
  } else if (ttsControls) {
    ttsControls.classList.add('hidden');
  }
}

let historyUnavailableAt = null;
async function loadTravelerHistory() {
  const base = getApiBase();
  if (!base || historyUnavailableAt === base) return;
  try {
    const response = await fetch(getTravelerHistoryUrl(), {
      headers: {
        'Bypass-Tunnel-Reminder': 'true'
      }
    });
    if (response.status === 404) {
      historyUnavailableAt = base;
      return;
    }
    const data = await response.json();

    if (data.status !== 'success') return;

    travelerHistory = data.history || [];
    renderTravelerHistory();
  } catch (error) {
    console.error('[Lyra Traveler] Failed to load history:', error);
  }
}

function renderTravelerHistory() {
  const historyList = document.getElementById('traveler-history-list');
  if (!historyList) return;

  if (travelerHistory.length === 0) {
    historyList.innerHTML = `
      <div class="text-center py-8 text-outline">
        <span class="material-symbols-outlined text-[40px] mb-3 text-white/15 block">image_search</span>
        <p class="font-body-md">No captures yet. Start by uploading an image.</p>
      </div>`;
    return;
  }

  historyList.innerHTML = travelerHistory
    .slice()
    .reverse()
    .map((item) => {
      const ts = new Date(item.timestamp).toLocaleString();
      const itemSafety = item && item.safety_flag ? item.safety_flag : 'none';
      const safetyColor = itemSafety === 'urgent' ? '#ffb4ab' : itemSafety === 'warning' ? '#ff9800' : '#4caf50';
      return `
        <div class="bento-card p-4 flex flex-col gap-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <p class="font-label-md text-label-md text-on-surface">${item.language} • ${item.mode}</p>
              <p class="font-body-md text-outline text-xs mt-1">${ts}</p>
            </div>
            <span class="px-2 py-1 rounded-full text-xs font-semibold" style="color: ${safetyColor}; background: rgba(255,180,170,0.1);">
              ${itemSafety === 'urgent' ? '🚨 Urgent' : itemSafety === 'warning' ? '⚠️ Warning' : '✓ OK'}
            </span>
          </div>
          <p class="font-body-md text-on-surface leading-relaxed text-sm line-clamp-3">${item.explanation}</p>
          ${item.has_audio ? '<p class="text-primary text-xs flex items-center gap-1"><span class="material-symbols-outlined text-sm">volume_up</span> Audio available</p>' : ''}
        </div>`;
    })
    .join('');
}

document.addEventListener('DOMContentLoaded', () => {
  const targetLanguage = document.getElementById('target-language');
  const persona = document.getElementById('persona');
  const targetLanguageMobile = document.getElementById('target-language-mobile');
  const personaMobile = document.getElementById('persona-mobile');

  if (targetLanguage) targetLanguage.value = DEFAULT_LANGUAGE;
  if (persona) persona.value = DEFAULT_PERSONA;
  if (targetLanguageMobile) targetLanguageMobile.value = DEFAULT_LANGUAGE;
  if (personaMobile) personaMobile.value = DEFAULT_PERSONA;

  syncField('source-text', 'source-text-mobile');
  syncField('target-language', 'target-language-mobile');
  syncField('persona', 'persona-mobile');

  initAutocomplete('target-language', 'language-suggestions', LANGUAGE_SUGGESTIONS);
  initAutocomplete('persona', 'persona-suggestions', PERSONA_SUGGESTIONS);
  initAutocomplete('target-language-mobile', 'language-suggestions-mobile', LANGUAGE_SUGGESTIONS);
  initAutocomplete('persona-mobile', 'persona-suggestions-mobile', PERSONA_SUGGESTIONS);

  document.getElementById('synthesize-btn')?.addEventListener('click', synthesize);
  document.getElementById('synthesize-btn-mobile')?.addEventListener('click', synthesize);
  document.getElementById('main-attach-btn')?.addEventListener('click', () => document.getElementById('main-doc-upload')?.click());
  document.getElementById('main-attach-btn-mobile')?.addEventListener('click', () => document.getElementById('main-doc-upload')?.click());
  document.getElementById('main-clear-doc-btn')?.addEventListener('click', clearMainDocument);
  document.getElementById('main-clear-doc-btn-mobile')?.addEventListener('click', clearMainDocument);

  document.getElementById('main-doc-upload')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleMainDocumentSelect(file);
  });

  // ===== TRAVELER MODE HANDLERS =====
  document.getElementById('upload-image-btn')?.addEventListener('click', () => {
    document.getElementById('image-file-input')?.click();
  });

  document.getElementById('image-file-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleImageSelect(file);
  });

  document.getElementById('camera-capture-btn')?.addEventListener('click', () => {
    document.getElementById('image-camera-input')?.click();
  });

  document.getElementById('camera-capture-btn-mobile')?.addEventListener('click', () => {
    document.getElementById('image-camera-input')?.click();
  });

  document.getElementById('image-camera-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleImageSelect(file);
  });

  document.getElementById('clear-image-btn')?.addEventListener('click', () => {
    travelerCurrentImage = null;
    clearTravelerPreviewUrl();
    document.getElementById('image-preview-container')?.classList.add('hidden');
    resetTravelerFlow();
  });

  document.getElementById('apply-translation-btn')?.addEventListener('click', () => requireBackend() && translateTravelerImage());
  document.getElementById('discover-context-btn')?.addEventListener('click', analyzeTravelerImage);

  // Mobile mic button placeholder
  document.getElementById('mic-btn-mobile')?.addEventListener('click', () => {
    console.log('[Lyra] mic button clicked (mobile)');
    // TODO: integrate Web Speech API or custom recording flow here
  });

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof HTMLElement)) return;
    if (!event.target.closest('.autocomplete-wrapper')) {
      document.querySelectorAll('.autocomplete-list').forEach((list) => {
        list.classList.add('hidden');
      });
      activeAutocomplete = null;
    }
  });

  initCopyButton();
  initBackground();

  // Navigation wiring
  const navItems = document.querySelectorAll('.nav-item');
  navItems.forEach((el) => {
    el.addEventListener('click', () => {
      const section = el.getAttribute('data-section') || 'translate';
      setActiveSection(section);
    });
  });

  const mobileItems = document.querySelectorAll('.mobile-nav-item');
  mobileItems.forEach((el) => {
    el.addEventListener('click', () => {
      const section = el.getAttribute('data-section') || 'translate';
      setActiveSection(section);
    });
  });

  window.addEventListener('resize', () => {
    syncMobileNavIndicator(appState.activeSection);
  });

  // History clear
  const clearBtn = document.getElementById('history-clear-btn');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      sessionHistory.length = 0;
      renderHistory();
    });
  }

  // Theme + effects + language
  document
    .querySelectorAll('#theme-options .theme-option')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const theme = btn.getAttribute('data-theme') || 'cosmic';
        applyTheme(theme);
      });
    });

  const effectsToggle = document.getElementById('effects-toggle');
  if (effectsToggle) {
    effectsToggle.addEventListener('click', () => {
      applyEffects(!appState.effectsEnabled);
    });
  }

  const backgroundToggle = document.getElementById('background-toggle');
  if (backgroundToggle) {
    backgroundToggle.addEventListener('click', () => {
      applyDynamicBackground(!appState.dynamicBackground);
    });
  }

  document.querySelectorAll('.ui-lang-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lang = btn.getAttribute('data-lang') || 'en';
      applyLanguage(lang);
    });
  });

  // Initial state
  applyTheme(appState.theme);
  applyEffects(appState.effectsEnabled);
  applyDynamicBackground(appState.dynamicBackground);
  applyLanguage(appState.uiLanguage);
  setActiveSection(appState.activeSection);

  // Load traveler history on startup
  loadTravelerHistory();
  // API URL ayar ekranı
  const apiUrlInput = document.getElementById('api-base-url-input');
  const apiUrlSaveBtn = document.getElementById('api-base-url-save-btn');
  const apiUrlStatus = document.getElementById('api-base-url-status');

  if (apiUrlInput) {
    apiUrlInput.value = getApiBase();
    updateTunnelLink('settings-tunnel-link', apiUrlInput.value);
    apiUrlInput.addEventListener('input', () => updateTunnelLink('settings-tunnel-link', ''));
  }

  if (apiUrlSaveBtn) {
    apiUrlSaveBtn.addEventListener('click', () => {
      const value = apiUrlInput.value.trim();
      if (!/^https:\/\/[^/?#\s]+\/?$/i.test(value) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(value)) {
        apiUrlStatus.textContent = 'Enter the HTTPS base URL without /health or other paths.';
        apiUrlStatus.classList.remove('hidden');
        return;
      }
      setApiBase(value);
      updateTunnelLink('settings-tunnel-link', value);
      updateTunnelLink('translation-tunnel-link', '');
      if (apiUrlStatus) {
        apiUrlStatus.textContent = 'Kaydedildi ✓';
        apiUrlStatus.classList.remove('hidden');
        setTimeout(() => apiUrlStatus.classList.add('hidden'), 2000);
      }
    });
  }
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.error('[Lyra] Service worker registration failed:', err);
      });
    });
  }
  let activeStream = null;

// --- 1. LIVE CAMERA LOGIC ---

async function startLiveCamera() {
  const video = document.getElementById('camera-feed');
  const img = document.getElementById('image-preview');
  const container = document.getElementById('image-preview-container');
  const overlay = document.getElementById('result-overlay');
  
  try {
    activeStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' }
    });
    
    video.srcObject = activeStream;
    video.classList.remove('hidden');
    img.classList.add('hidden');
    container.classList.remove('hidden');
    
    // Reset states
    overlay?.classList.add('hidden');
    container.classList.remove('is-scanning');
  } catch (err) {
    console.warn('[Lyra Traveler] Camera access denied or unavailable:', err);
  }
}

function stopLiveCamera() {
  if (activeStream) {
    activeStream.getTracks().forEach(track => track.stop());
    activeStream = null;
  }
}

// Programmatic Capture (Freeze Frame)
function captureCameraFrame() {
  const video = document.getElementById('camera-feed');
  const img = document.getElementById('image-preview');
  
  if (!video.videoWidth) return; 

  const canvas = document.createElement('canvas');
  const scale = Math.min(1, TRAVELER_IMAGE_MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d');
  
  // Draw current video frame to canvas
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  
  canvas.toBlob(blob => {
    if (!blob) return;
    stopLiveCamera();
    
    // Switch to static image preview
    video.classList.add('hidden');
    img.classList.remove('hidden');
    
    // Pass into your existing Traveler state variables
    resetTravelerFlow();
    travelerCurrentImage = blob;
    clearTravelerPreviewUrl();
    travelerCurrentImagePreviewUrl = URL.createObjectURL(blob);
    img.src = travelerCurrentImagePreviewUrl;

    const applyBtn = document.getElementById('apply-translation-btn');
    if (applyBtn) {
      applyBtn.classList.remove('hidden');
      applyBtn.disabled = false;
      setTravelerButtonLabel(applyBtn, 'Apply Quick Translation');
    }
  }, 'image/jpeg', 0.9);
}

// --- 2. INTERCEPTING EXISTING FLOWS ---

// Start camera automatically when entering Traveler Mode
const _originalSetActiveSection = setActiveSection;
setActiveSection = function(section) {
  _originalSetActiveSection(section);
  if (section === 'traveler' && !travelerCurrentImage && !activeStream) {
    startLiveCamera();
  } else {
    stopLiveCamera();
  }
};

// Force video off if the user decides to manually upload a file (Action A)
const _originalHandleImageSelect = handleImageSelect;
handleImageSelect = async function(file) {
  stopLiveCamera();
  document.getElementById('camera-feed')?.classList.add('hidden');
  document.getElementById('image-preview')?.classList.remove('hidden');
  document.getElementById('result-overlay')?.classList.add('hidden');
  await _originalHandleImageSelect(file);
};

// Trigger Scanner Animation & Overlay Reveal automatically
const _originalSetTravelerTranslationLoading = setTravelerTranslationLoading;
setTravelerTranslationLoading = function(isLoading, failure) {
  _originalSetTravelerTranslationLoading(isLoading, failure);
  
  const container = document.getElementById('image-preview-container');
  const overlay = document.getElementById('result-overlay');
  const overlayText = document.getElementById('overlay-translation-text');
  
  if (isLoading) {
    container?.classList.add('is-scanning');
    overlay?.classList.add('hidden');
  } else {
    container?.classList.remove('is-scanning');
    
    // Show glassmorphism result directly over the image
    if (travelerCurrentTranslation && travelerCurrentTranslation.length <= 140 && travelerCurrentTranslation !== 'NO_TEXT_FOUND') {
      overlay?.classList.remove('hidden');
      if (overlayText) overlayText.textContent = travelerCurrentTranslation;
    }
  }
};

// --- 3. WIRING UP BUTTONS ---

  // Restart the camera feed if they hit "Clear"
  document.getElementById('clear-image-btn')?.addEventListener('click', () => {
    document.getElementById('result-overlay')?.classList.add('hidden');
    startLiveCamera();
  });
  document.getElementById('save-to-history-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('save-to-history-btn');
    const originalContent = btn.innerHTML;
    
    // UI Feedback: Show saving state
    btn.innerHTML = '<span class="material-symbols-outlined animate-spin">sync</span><span>Saving...</span>';
    btn.disabled = true;

    try {
      const response = await fetch(getTravelerHistoryUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Bypass-Tunnel-Reminder': 'true'
        },
        body: JSON.stringify({
          language: document.getElementById('traveler-language').value || 'English',
          mode: document.getElementById('traveler-mode').value || 'object',
          translation: travelerCurrentTranslation,
          explanation: document.getElementById('traveler-explanation')?.textContent || '',
          timestamp: Date.now()
        })
      });

      if (!response.ok) throw new Error('Backend returned ' + response.status);

      // UI Feedback: Success
      btn.innerHTML = '<span class="material-symbols-outlined text-green-400">check</span><span>Saved!</span>';
      
      // Refresh the history list on the UI to show the new item
      await loadTravelerHistory();

    } catch (error) {
      console.error('[Lyra Traveler] Save failed:', error);
      btn.innerHTML = '<span class="material-symbols-outlined text-error">error</span><span>Failed</span>';
    } finally {
      // Revert button back to normal after 2 seconds
      setTimeout(() => {
        btn.innerHTML = originalContent;
        btn.disabled = false;
      }, 2000);
    }
  });
  // Hijack the existing 'Take Photo' buttons: 
  // If the stream is active, capture the frame instead of opening the file picker.
  const handleCaptureBtnClick = (e) => {
    if (activeStream) {
      e.preventDefault(); 
      e.stopImmediatePropagation(); // Prevent a second native camera dialog.
      captureCameraFrame();
    }
  };

  // Attach in the capture phase (true) so it intercepts before your existing logic runs
  document.getElementById('camera-capture-btn')?.addEventListener('click', handleCaptureBtnClick, true);
  document.getElementById('camera-capture-btn-mobile')?.addEventListener('click', handleCaptureBtnClick, true);
});


// Optional deeper research, using the same Kaggle backend as quick analysis.
let travelerExpansionController = null;
let travelerAnalysisContext = null;

function isTurkish(language) {
  return /^(tr(?:-tr)?|turkish|türkçe|turkce)$/i.test(language.trim());
}

function configureBarcodePanel(mode, language) {
  const tr = isTurkish(language);
  const supported = mode === 'product' || mode === 'object';
  document.getElementById('barcode-panel').classList.toggle('hidden', !supported);
  document.getElementById('barcode-label').textContent = tr ? 'Ürün barkodu' : 'Product barcode';
  document.getElementById('barcode-hint').textContent = tr
    ? 'Fotoğraftan otomatik tarama için boş bırakın veya barkod numarasını girin.'
    : 'Leave blank to scan the photo automatically, or enter the barcode digits.';
  document.getElementById('expand-traveler-btn').textContent = tr ? 'Ayrıntıları incele' : 'Explore Further';
}

function validBarcode(code) {
  return /^(?:[0-9]{8}|[0-9]{12,14})$/.test(code) && !/^0+$/.test(code) &&
    [...code].reverse().reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10 === 0;
}

function resetTravelerExpansion() {
  travelerExpansionController?.abort();
  travelerExpansionController = null;
  travelerAnalysisContext = null;
  document.getElementById('traveler-expanded-card')?.classList.add('hidden');
  const text = document.getElementById('traveler-expanded-explanation');
  if (text) text.textContent = '';
  const sources = document.getElementById('traveler-expanded-sources');
  if (sources) sources.replaceChildren();
  const status = document.getElementById('traveler-expand-status');
  if (status) status.textContent = '';
  const button = document.getElementById('expand-traveler-btn');
  if (button) {
    button.disabled = true;
    button.textContent = 'Explore Further';
  }
}

async function expandTravelerImage() {
  const button = document.getElementById('expand-traveler-btn');
  const status = document.getElementById('traveler-expand-status');
  if (!button || button.disabled || !travelerCurrentImage) return;
  const context = travelerAnalysisContext;
  if (!context) return;
  const tr = isTurkish(context.language);
  const field = document.getElementById('traveler-barcode');
  const code = ['product', 'object'].includes(context.mode) ? field.value.replace(/[\s-]/g, '') : '';
  if (code && !validBarcode(code)) {
    status.textContent = tr ? 'Barkodu kontrol edin. Kontrol basamağı dahil 8, 12, 13 veya 14 rakam girin.'
      : 'Check the barcode. Enter 8, 12, 13 or 14 digits including the check digit.';
    field.focus();
    return;
  }
  const controller = new AbortController();
  travelerExpansionController?.abort();
  travelerExpansionController = controller;
  button.disabled = true;
  document.getElementById('traveler-expanded-card').classList.add('hidden');
  button.textContent = tr ? 'İnceleniyor…' : 'Exploring…';
  status.textContent = tr ? 'Görsel ve varsa ürün kaydı inceleniyor…' : 'Taking a closer look and checking product information when available…';
  const timeout = setTimeout(() => controller.abort(), 100000);
  try {
    const blob = await getTravelerUploadBlob();
    if (controller.signal.aborted) throw controller.signal.reason;
    if (!blob || blob.size > 5 * 1024 * 1024) {
      throw new Error('Please choose an image smaller than 5 MB.');
    }

    const form = new FormData();
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type];
    if (!extension) throw new Error('Please choose a JPEG, PNG or WebP image.');
    form.append('image', blob, `photo.${extension}`);
    form.append('target_language', context.language);
    form.append('mode', context.mode);
    if (code) form.append('barcode', code);
    form.append('initial_analysis', context.explanation.slice(0, 2000));
    const response = await sendXplorePhoto(getTravelerExpandUrl(), form, controller.signal);
    if (response.status === 404) {
      throw new Error('Explore Further is not active on your backend yet. Start the updated Kaggle backend and check the API URL in Settings.');
    }
    if (!(response.headers.get('content-type') || '').includes('application/json')) {
      throw new Error('Cannot reach the backend. Check that Kaggle and the tunnel are running, and update the API URL in Settings.');
    }
    const data = await response.json();
    if (!response.ok || data.status !== 'success') {
      const detail = typeof data.detail === 'string' ? data.detail : data.message;
      throw new Error(detail || 'Expanded analysis could not be completed. Please try again.');
    }
    if (typeof data.explanation !== 'string' || !data.explanation.trim()) {
      throw new Error('No expanded explanation was returned. Please try again.');
    }
    if (travelerExpansionController !== controller) return;
    if (code && (data.barcode_method !== 'manual' || data.barcodes?.[0] !== code)) {
      throw new Error(tr ? 'Elle giriş için güncel Kaggle defterini çalıştırın.' : 'Run the updated Kaggle notebook to use manual barcodes.');
    }
    renderXploreText(document.getElementById('traveler-expanded-explanation'), data.explanation);
    const list = document.getElementById('traveler-expanded-sources');
    list.replaceChildren();
    const seen = new Set();
    for (const source of Array.isArray(data.sources) ? data.sources.slice(0, 3) : []) {
      if (typeof source !== 'string' ||
          !/^https:\/\/world\.openfoodfacts\.org\/product\/(?:[0-9]{8}|[0-9]{12,14})$/.test(source) ||
          seen.has(source)) continue;
      seen.add(source);
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = source;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'underline text-primary';
      link.textContent = `Open Food Facts · ${source.split('/').pop()}`;
      item.append(link);
      list.append(item);
    }
    document.getElementById('traveler-expanded-card').classList.remove('hidden');
    const prefix = data.barcode_method === 'scan' ? (tr ? 'Fotoğraftan okundu' : 'Scanned') :
      data.barcode_method === 'manual' ? (tr ? 'Elle girildi' : 'Entered') : '';
    const messages = {
      found: tr ? 'Ürün verileri Open Food Facts katkıcılarından alınmıştır (ODbL).' : 'Product data from Open Food Facts contributors (ODbL).',
      unavailable: tr ? 'Open Food Facts şu anda erişilemiyor.' : 'Open Food Facts was unavailable.',
      not_found: tr ? 'Open Food Facts üzerinde eşleşen ürün bulunamadı.' : 'No matching product was found in Open Food Facts.',
      multiple: tr ? 'Birden fazla barkod bulundu. Birini elle girin.' : 'Multiple barcodes detected. Enter one manually.',
      none: tr ? 'Açıklama görsele dayanıyor. Harici ürün kaydı alınmadı.' : 'Based on the photo. No external product record retrieved.',
    };
    const key = seen.size ? 'found' : data.barcode_method === 'multiple' ? 'multiple' :
      ['unavailable', 'not_found'].includes(data.lookup_status) ? data.lookup_status : 'none';
    status.textContent = (prefix ? prefix + ' · ' + data.barcodes[0] + ' — ' : '') + messages[key];
    button.textContent = tr ? 'Tekrar incele' : 'Explore Again';
  } catch (error) {
    if (travelerExpansionController !== controller) return;
    status.textContent = error.name === 'AbortError' ?
      'This is taking too long. Please try again.' : error.message;
    button.textContent = 'Try Again';
  } finally {
    clearTimeout(timeout);
    if (travelerExpansionController === controller) {
      travelerExpansionController = null;
      button.disabled = false;
    }
  }
}

document.getElementById('expand-traveler-btn')?.addEventListener('click', expandTravelerImage);

document.getElementById('traveler-barcode').addEventListener('input', () => {
  const context = travelerAnalysisContext;
  if (!context) return;
  resetTravelerExpansion();
  travelerAnalysisContext = context;
  configureBarcodePanel(context.mode, context.language);
  document.getElementById('expand-traveler-btn').disabled = false;
});

for (const id of ['traveler-language', 'traveler-mode']) {
  document.getElementById(id).addEventListener('input', () => {
    if (!travelerCurrentImage) return;
    resetTravelerFlow();
    const apply = document.getElementById('apply-translation-btn');
    apply.classList.remove('hidden');
    apply.disabled = false;
    document.getElementById('result-overlay')?.classList.add('hidden');
  });
}
