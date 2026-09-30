// --- 1. LECTURE DES DONNÉES DU FICHIER CSV ---
let perfumeData = [];
let productCardElements = []; // Store DOM elements for reuse
let currentSearchQuery = '';
let selectedNoteFilters = new Set();
let availableNoteFilters = [];
let currentCategoryFilter = '';
let availableCategories = [];

// Sources canoniques du catalogue publiées depuis Google Sheets.
const PRODUCTS_CSV_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vRWkEn3roOziU4Hb1piZSYuxGUVSjHCx1ggeERvV07kyRhpX4OreKdwr8KzRv-zCu4JOT_7CUCM9iYH/pub?gid=1451146984&single=true&output=csv';
const VARIANTS_CSV_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vRWkEn3roOziU4Hb1piZSYuxGUVSjHCx1ggeERvV07kyRhpX4OreKdwr8KzRv-zCu4JOT_7CUCM9iYH/pub?gid=1302305435&single=true&output=csv';

// Utility function for debouncing
function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

function parseCSV(text) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ',' && !quoted) {
      row.push(value.trim());
      value = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(value.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = '';
    } else {
      value += character;
    }
  }

  row.push(value.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function csvRecords(text) {
  const rows = parseCSV(text);
  const headers = (rows.shift() || []).map((header) => header.replace(/^\uFEFF/, '').trim());
  return rows.map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] || ''])));
}

function isActive(value) {
  return String(value || '').trim().toLowerCase() === 'true';
}

function formatCatalogPrice(value) {
  const amount = Number.parseFloat(String(value || '').replace(',', '.'));
  return Number.isFinite(amount) ? `${amount.toFixed(2).replace('.', ',')} €` : '';
}

function normalizeProduct(product, variants) {
  const activeVariants = variants
    .filter((variant) => isActive(variant.actif))
    .map((variant) => ({
      label: String(variant.variante || '').trim() || String(variant.ref_code || '').trim(),
      price: formatCatalogPrice(variant.prix),
      refCode: String(variant.ref_code || '').trim(),
      imageUrl: String(variant.image_url_override || '').trim(),
      sortOrder: Number.parseInt(variant.ordre, 10) || 999,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'fr'));

  const primaryVariant = activeVariants[0];
  const referenceCodes = activeVariants.map((variant) => variant.refCode).filter(Boolean).join(' ');
  const originalName = String(product.nom || '').toLowerCase();
  const originalBrand = String(product.marque || '').toLowerCase();
  const originalGamme = (product.gamme || '').toLowerCase();
  const originalNotes = (product.notes || '').toLowerCase();
  const productNumber = product.product_id.toLowerCase();
  const searchableText = `${originalName} ${originalBrand} ${originalGamme} ${originalNotes} ${referenceCodes.toLowerCase()} ${productNumber}`;

  return {
    // Format de compatibilité temporaire avec les composants actuels de la boutique.
    'n°': product.product_id,
    displayReference: primaryVariant?.refCode || product.product_id,
    ':': product.marque || '',
    Nom: product.nom || '',
    Gamme: product.gamme || '',
    Type: product.public || '',
    Notes: product.notes || '',
    Details: product.details || '',
    Categorie: product.categorie || '',
    'Lien Image': primaryVariant?.imageUrl || product.image_url || '',
    variants: activeVariants,
    searchableText,
    searchableProductNumber: `${productNumber} ${referenceCodes.toLowerCase()}`,
    notesList: parseNotesList(product.notes || ''),
  };
}

// Lit les deux feuilles publiées, puis les joint par product_id dans le navigateur.
async function loadCSVData() {
  try {
    const [productsResponse, variantsResponse] = await Promise.all([fetch(PRODUCTS_CSV_URL), fetch(VARIANTS_CSV_URL)]);
    if (!productsResponse.ok || !variantsResponse.ok) {
      throw new Error(`Produits: ${productsResponse.status}; variantes: ${variantsResponse.status}`);
    }

    const [products, variants] = await Promise.all([productsResponse.text(), variantsResponse.text()]);
    const variantsByProductId = new Map();
    csvRecords(variants).forEach((variant) => {
      const productId = variant.product_id.trim();
      if (!variantsByProductId.has(productId)) variantsByProductId.set(productId, []);
      variantsByProductId.get(productId).push(variant);
    });

    perfumeData = csvRecords(products)
      .filter((product) => isActive(product.actif))
      .map((product) => normalizeProduct(product, variantsByProductId.get(product.product_id.trim()) || []))
      .filter((product) => product.variants.length > 0);

    initNotesFilters();
    initCategoryFilters();
    renderProducts(); // Afficher les produits après chargement des données
  } catch (error) {
    console.error('Erreur lors du chargement du catalogue:', error);
    // Afficher un message d'erreur dans la grille
    const grid = document.getElementById('product-grid');
    grid.innerHTML =
      '<div style="grid-column: 1 / -1; text-align: center; padding: 50px; color: red; font-size: 1.5em; font-weight: bold;">ERREUR: Impossible de charger le catalogue depuis Google Sheets. Veuillez vérifier votre connexion internet.</div>';
  }
}

// Fonction pour parser une ligne CSV (gère les virgules dans les champs et les guillemets)
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      inQuotes = !inQuotes;
      current += char; // Garder les guillemets pour l'instant
    } else if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current);

  // Nettoyer les guillemets entourant les valeurs (standard CSV)
  return result.map((val) => {
    val = val.trim();
    if (val.startsWith('"') && val.endsWith('"')) {
      // Enlever les guillemets de début et de fin, et remplacer les doubles guillemets par un simple
      return val.substring(1, val.length - 1).replace(/""/g, '"');
    }
    return val;
  });
}

// --- 2. FONCTIONS JAVASCRIPT ---

// Function to capitalize the first letter of each word in a string
function capitalizeWords(str) {
  if (!str) return str;
  return str.toLowerCase().replace(/\b\w/g, (match) => match.toUpperCase()); // Remplace la première lettre de chaque mot
}

// Function to replace 'g' with '9', 'E' with '3', 'i' with '1', and 'o' with '0' in each word
// Only for brand and product name, not for gamme
// Case insensitive, one type of replacement per word (replace all occurrences of the first found character type)
function transformWord(word) {
  if (!word) return word;

  // Split by spaces to handle multi-word strings
  const words = word.split(' ');

  return words
    .map((w) => {
      if (!w) return w;

      // Check for each character type and replace all occurrences of the first found type
      // Look for g/G first
      if (w.search(/[gG]/i) !== -1) {
        return w.replace(/[gG]/gi, '9');
      }

      // Look for E/e next
      if (w.search(/[eE]/) !== -1) {
        return w.replace(/[eE]/g, '3');
      }

      // Look for i/I next
      if (w.search(/[iI]/) !== -1) {
        return w.replace(/[iI]/gi, '1');
      }

      // Look for o/O last
      if (w.search(/[oO]/i) !== -1) {
        return w.replace(/[oO]/gi, '0');
      }

      // If no characters to replace, return original word
      return w;
    })
    .join(' ');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseNotesList(notes) {
  const cleanedNotes = (notes || '').trim();
  if (!cleanedNotes) {
    return [];
  }

  return cleanedNotes
    .split(/\r?\n|;\s*|,\s*/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeNoteValue(note) {
  return (note || '').trim().toLowerCase();
}

function initNotesFilters() {
  const notesMap = new Map();

  perfumeData.forEach((product) => {
    const notesList = product.notesList || parseNotesList(product.Notes);
    notesList.forEach((note) => {
      const normalized = normalizeNoteValue(note);
      if (normalized && !notesMap.has(normalized)) {
        notesMap.set(normalized, note.trim());
      }
    });
  });

  availableNoteFilters = Array.from(notesMap.entries())
    .sort((a, b) => a[1].localeCompare(b[1], 'fr', { sensitivity: 'base' }))
    .map(([value, label]) => ({ value, label }));

  buildNotesFilterList(new Map());
  updateNotesFilterButtonState();
}

function buildNotesFilterList(noteCounts = new Map()) {
  const notesFilterList = document.getElementById('notesFilterList');
  if (!notesFilterList) return;

  notesFilterList.innerHTML = availableNoteFilters
    .map(
      (note) => {
        const count = noteCounts.get(note.value) || 0;
        const isDisabled = count === 0 && !selectedNoteFilters.has(note.value);
        return `
        <label class="notes-filter-item ${isDisabled ? 'is-disabled' : ''}">
          <input type="checkbox" value="${escapeHtml(note.value)}" ${selectedNoteFilters.has(note.value) ? 'checked' : ''} ${isDisabled ? 'disabled' : ''} />
          <span>${escapeHtml(note.label)}</span>
          <span class="note-count">${count}</span>
        </label>
      `;
      },
    )
    .join('');
}

function getNoteCounts(products) {
  const noteCounts = new Map();

  availableNoteFilters.forEach((note) => {
    noteCounts.set(note.value, 0);
  });

  products.forEach((product) => {
    const notesList = product.notesList || parseNotesList(product.Notes);
    notesList.forEach((note) => {
      const normalized = normalizeNoteValue(note);
      if (noteCounts.has(normalized)) {
        noteCounts.set(normalized, noteCounts.get(normalized) + 1);
      }
    });
  });

  return noteCounts;
}

function updateNotesFilterButtonState() {
  const toggleButton = document.getElementById('notesFilterToggle');
  const countBadge = document.getElementById('notesFilterCount');

  if (!toggleButton || !countBadge) return;

  const selectedCount = selectedNoteFilters.size;
  toggleButton.classList.toggle('active', selectedCount > 0);
  countBadge.textContent = selectedCount.toString();
  countBadge.style.display = selectedCount > 0 ? 'inline-flex' : 'none';
}

function getSelectedNotesFromUI() {
  const notesFilterList = document.getElementById('notesFilterList');
  if (!notesFilterList) return [];

  return Array.from(notesFilterList.querySelectorAll('input[type="checkbox"]:checked')).map((input) =>
    normalizeNoteValue(input.value),
  );
}

function initCategoryFilters() {
  const categoryCollator = new Intl.Collator('fr', { sensitivity: 'base' });
  availableCategories = [...new Set(perfumeData.map((product) => String(product.Categorie || '').trim()).filter(Boolean))].sort(
    categoryCollator.compare,
  );
  buildCategoryFilterList();
  updateCategoryFilterButtonState();
}

function buildCategoryFilterList() {
  const categoryFilterList = document.getElementById('categoryFilterList');
  if (!categoryFilterList) return;

  categoryFilterList.innerHTML = availableCategories
    .map(
      (category) => `
        <button class="category-filter-option ${category === currentCategoryFilter ? 'active' : ''}" type="button" data-category="${escapeHtml(category)}" aria-pressed="${category === currentCategoryFilter}">
          ${escapeHtml(category)}
        </button>
      `,
    )
    .join('');
}

function updateCategoryFilterButtonState() {
  const toggleButton = document.getElementById('categoryFilterToggle');
  const label = document.getElementById('categoryFilterLabel');
  const clearButton = document.getElementById('clearCategoryFilter');
  if (!toggleButton || !label || !clearButton) return;

  const hasActiveCategory = Boolean(currentCategoryFilter);
  toggleButton.classList.toggle('active', hasActiveCategory);
  label.textContent = 'Catégories';
  toggleButton.setAttribute(
    'aria-label',
    hasActiveCategory ? `Filtre catégorie actif : ${currentCategoryFilter}` : 'Filtrer par catégorie',
  );
  clearButton.hidden = !hasActiveCategory;
}

function clearCategoryFilter() {
  if (!currentCategoryFilter) return;
  currentCategoryFilter = '';
  buildCategoryFilterList();
  updateCategoryFilterButtonState();
}

function applyActiveFilters(product) {
  if (currentFilter === 'Homme' && !(product.Type.includes('Homme') || product.Type.includes('Mixte'))) {
    return false;
  }

  if (currentFilter === 'Femme' && !(product.Type.includes('Femme') || product.Type.includes('Mixte'))) {
    return false;
  }

  if (currentCategoryFilter && String(product.Categorie || '').trim() !== currentCategoryFilter) {
    return false;
  }

  if (currentSearchQuery) {
    const normalizedQuery = currentSearchQuery.replace(/^0+(?=\d)/, '');
    const matchesSearch =
      (product.searchableText && product.searchableText.includes(currentSearchQuery)) ||
      (normalizedQuery && product.searchableProductNumber && product.searchableProductNumber.includes(normalizedQuery));

    if (!matchesSearch) {
      return false;
    }
  }

  if (selectedNoteFilters.size > 0) {
    const productNotes = product.notesList || parseNotesList(product.Notes);
    const normalizedProductNotes = productNotes.map((note) => normalizeNoteValue(note));
    const matchesNoteFilter = Array.from(selectedNoteFilters).every((note) => normalizedProductNotes.includes(note));

    if (!matchesNoteFilter) {
      return false;
    }
  }

  return true;
}

function formatNotesMarkup(notes) {
  const noteItems = parseNotesList(notes);
  if (noteItems.length === 0) {
    return '<p class="notes-empty">Aucune note disponible.</p>';
  }

  return `
    <div class="notes-bars-popup">
      ${noteItems
        .map((item, index) => {
          const palette = ['#eef4ff', '#dfeee8', '#c95b18', '#95521a', '#6c4320', '#aab7b5', '#6d463c', '#b58a1f', '#a69cab', '#a29b90'];
          const width = Math.max(58, 100 - index * 7);
          const backgroundColor = palette[index % palette.length];
          const textColor = index <= 1 ? '#111' : '#f5f5f5';
          return `
            <div class="note-bar-popup" style="width:${width}%; background:${backgroundColor}; color:${textColor};">
              <span>${escapeHtml(item)}</span>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

const grid = document.getElementById('product-grid');
const filterButtons = document.querySelectorAll('.filter-btn[data-filter]');
const sortButtons = document.querySelectorAll('.sort-btn');
const itemsPerRowInput = document.getElementById('items-per-row');
const bottomSortSelect = document.getElementById('bottom-sort-select');
const sortMenuLabels = {
  brand: 'Trier par marque',
  name: 'Trier par nom',
  number: 'Trier par numéro',
};

let currentFilter = 'all';
let currentSort = 'brand'; // Default sorting by brand

function updateSortMenuState() {
  const label = document.getElementById('sortMenuLabel');
  const options = document.querySelectorAll('.sort-menu-option');
  if (label) label.textContent = sortMenuLabels[currentSort] || sortMenuLabels.brand;

  options.forEach((option) => {
    const isActive = option.getAttribute('data-sort') === currentSort;
    option.classList.toggle('active', isActive);
    option.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

// Fonction pour générer le HTML d'une carte produit
function createCardHTML(product) {
  // Gestion du Type pour le filtrage
  const productType = product.Type || '';
  const isHomme = productType.includes('Homme') || productType.includes('Mixte');
  const isFemme = productType.includes('Femme') || productType.includes('Mixte');
  const notesValue = product.Notes ? product.Notes.trim() : '';

  // Si l'image est manquante, affichez un placeholder
  const imageUrl =
    product['Lien Image'] && product['Lien Image'].trim() !== ''
      ? product['Lien Image']
      : 'https://via.placeholder.com/150x150?text=Image+Non+Trouvée'; // Placeholder visuel

  // Les variantes viennent désormais de leur feuille dédiée. Le libellé peut être
  // une contenance, une couleur ou toute autre option de vente.
  const availableSizes = (product.variants || []).map((variant) => ({
    size: variant.label,
    sizeValue: Number.parseInt(variant.label, 10) || 0,
    price: variant.price,
    refCode: variant.refCode,
    imageUrl: variant.imageUrl,
    sortOrder: variant.sortOrder,
  }));

  availableSizes.sort((a, b) => a.sortOrder - b.sortOrder || b.sizeValue - a.sizeValue);

  const largestSize = availableSizes[0];
  const mainPrice = largestSize?.price || '—';
  const initialReference = largestSize?.refCode || product.displayReference || product['n°'];

  // Générer les options de taille pour le sélecteur
  let sizeOptionsHtml = '';
  if (availableSizes.length > 0) {
    availableSizes.forEach((item, index) => {
      const isSelected = index === 0; // La première (plus grande) est sélectionnée par défaut
      sizeOptionsHtml += `
        <div class="size-option ${isSelected ? 'selected' : ''}" data-size="${escapeHtml(item.size)}" data-price="${escapeHtml(item.price)}" data-ref-code="${escapeHtml(item.refCode || '')}" data-image-url="${escapeHtml(item.imageUrl || '')}">
          <div class="size-value">${item.size}</div>
        </div>`;
    });
  }

  // Gestion du prix public (basé sur 100ml)
  const publicPrice100ml =
    product['Prix public 100ml'] && product['Prix public 100ml'].trim() !== '' ? product['Prix public 100ml'] : null;

  // Convertir le prix public 100ml en nombre pour les calculs
  let publicPriceValue = null;
  if (publicPrice100ml) {
    // Extraire la valeur numérique du prix (ex: "35,00 €" -> 35.00)
    const priceStr = publicPrice100ml.replace(' €', '').replace(',', '.');
    publicPriceValue = parseFloat(priceStr);
  }

  // Calculer le prix public pour la taille sélectionnée (proportionnellement)
  let displayedPublicPrice = null;
  if (publicPriceValue && largestSize) {
    const selectedSizeValue = largestSize.sizeValue; // Valeur en ml de la taille sélectionnée
    // Calculer le prix proportionnellement: (prix_100ml * taille_selectionnee) / 100
    const calculatedPrice = (publicPriceValue * selectedSizeValue) / 100;
    displayedPublicPrice = calculatedPrice.toFixed(2).replace('.', ',') + ' €';
  }

  const publicPriceHtml = displayedPublicPrice
    ? `<div class="public-price-container">
         <div class="public-price-label">PRIX ORIGINAL</div>
         <div class="public-price-value">${displayedPublicPrice}</div>
       </div>`
    : '<div></div>';

  // Capitaliser le nom du produit
  const productName = capitalizeWords(product.Nom || 'N/A');

  // Apply transformation to brand and product name only (not gamme)
  const transformedBrand = transformWord((product[':'] || 'N/A').toUpperCase());
  const transformedProductName = transformWord(productName);
  const productInfo = [product.Gamme ? capitalizeWords(product.Gamme) : '', productType]
    .filter(Boolean)
    .join(' - ');
  const categoryTagHtml = product.Categorie
    ? `<span class="category-tag">${escapeHtml(capitalizeWords(product.Categorie))}</span>`
    : '';
  const notesButtonHtml = notesValue
    ? `
      <button class="view-notes-btn" type="button" data-notes="${escapeHtml(notesValue)}" aria-label="Voir les notes du parfum">
        <span class="material-icons">visibility</span>
      </button>
    `
    : '';

  // HTML de la carte
  return `
          <div class="product-card"
               data-type="${escapeHtml(productType)}"
               data-is-homme="${isHomme}"
               data-is-femme="${isFemme}"
               data-product-number="${product['n°']}"
               data-brand="${escapeHtml(product[':'] || '')}"
               data-name="${escapeHtml(product.Nom || '')}"
               data-gamme="${escapeHtml(product.Gamme || '')}"
               data-image-url="${escapeHtml(imageUrl)}"
               data-default-image-url="${escapeHtml(imageUrl)}"
               data-notes="${escapeHtml(notesValue)}"
               ${publicPrice100ml ? `data-public-price-100ml="${escapeHtml(publicPrice100ml)}"` : ''}>

              <div class="card-image-container">
                  <div class="product-number ${escapeHtml(productType)}" data-product-reference>n° ${escapeHtml(initialReference)}</div>
                  <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(transformedProductName)}" class="card-image">
                  <div class="card-actions">
                    <button class="add-to-cart-btn" type="button" data-product-number="${product['n°']}" aria-label="Ajouter au panier">
                      <span class="material-icons">add</span>
                    </button>
                    ${notesButtonHtml}
                  </div>
              </div>

              <div class="card-content">
                  <div class="card-content-main">
                      <div class="product-brand">${transformedBrand}</div>
                      <div style="margin-top: 0; margin-bottom: 4px;">${transformedProductName}</div>
                      <div class="product-info">${escapeHtml(productInfo)}</div>
                  </div>

                  <!-- Sélecteur de tailles -->
                  <div class="size-selector">
                    ${sizeOptionsHtml}
                  </div>

                  <!-- Conteneur de prix -->
                  <div class="price-container">
                    <div class="price-left-meta">
                      ${categoryTagHtml}
                      ${publicPriceHtml}
                    </div>
                    <div class="price-circle-container">
                      <div class="price-circle">
                        <div class="price-label">PRIX</div>
                        <div class="price-value">${mainPrice}</div>
                      </div>
                    </div>
                  </div>
              </div>

              <!--
                <div class="card-footer">
              </div>
              -->
          </div>
      `;
}

// Fonction renderProducts redéfinie plus bas avec les fonctionnalités de mise en évidence du panier
// Voir ligne 1039 pour la version complète avec mise en évidence des articles ajoutés au panier

// --- 3. ÉVÉNEMENTS (Interaction Utilisateur) ---

// Gestion des clics sur les boutons de filtre (dans la bottom bar)
document.querySelectorAll('.bottombar .filter-btn[data-filter]').forEach((button) => {
  button.addEventListener('click', function () {
    const isAlreadyActive = this.classList.contains('active');
    document.querySelectorAll('.bottombar .filter-btn[data-filter]').forEach((btn) => btn.classList.remove('active'));
    if (!isAlreadyActive) this.classList.add('active');

    // Le filtre Homme/Femme remplace toujours une catégorie sélectionnée.
    clearCategoryFilter();

    // Un second clic retire le filtre Homme/Femme.
    currentFilter = isAlreadyActive ? 'all' : this.getAttribute('data-filter');
    renderProducts();
  });
});

// Gestion des clics sur les boutons de tri (dans la top bar)
if (sortButtons.length > 0) {
  sortButtons.forEach((button) => {
    button.addEventListener('click', function () {
      // Désactiver tous les boutons de tri
      sortButtons.forEach((btn) => {
        btn.classList.remove('active');
      });

      // Activer le bouton cliqué
      this.classList.add('active');

      // Mettre à jour et redessiner
      currentSort = this.getAttribute('data-sort');
      // Mettre à jour le select de la bottom bar
      if (bottomSortSelect) {
        bottomSortSelect.value = currentSort;
      }
      renderProducts();
    });
  });
}

// Gestion du changement de tri dans le select de la bottom bar
if (bottomSortSelect) {
  bottomSortSelect.addEventListener('change', function () {
    // Désactiver tous les boutons de tri dans la top bar
    if (sortButtons.length > 0) {
      sortButtons.forEach((btn) => {
        btn.classList.remove('active');
      });
    }

    // Activer le bouton correspondant dans la top bar
    const activeSortButton = document.querySelector(`.sort-btn[data-sort="${this.value}"]`);
    if (activeSortButton) {
      activeSortButton.classList.add('active');
    }

    // Mettre à jour et redessiner
    currentSort = this.value;
    renderProducts();
  });
}

// Gestion du changement du nombre de cartes par ligne
if (itemsPerRowInput) {
  itemsPerRowInput.addEventListener('change', () => {
    const cardsPerRow = parseInt(itemsPerRowInput.value) || 3; // Fallback to 3 if input is invalid
    document.documentElement.style.setProperty('--cards-per-row', cardsPerRow);
    // No need to call renderProducts() as changing CSS variable will re-layout
  });
}

// Gestion des clics sur les boutons de tri
sortButtons.forEach((button) => {
  button.addEventListener('click', function () {
    // Désactiver tous les boutons de tri
    sortButtons.forEach((btn) => {
      btn.classList.remove('active');
    });

    // Activer le bouton cliqué
    this.classList.add('active');

    // Mettre à jour et redessiner
    currentSort = this.getAttribute('data-sort');
    renderProducts();
  });
});

// Fonction pour imprimer les cartes en format A4
function printCards() {
  // Créer une copie des données pour le tri
  let printData = [...perfumeData];

  // Appliquer le même filtre que sur l'écran
  printData = printData.filter((product) => {
    const matchesAudience =
      currentFilter === 'all' ||
      (currentFilter === 'Homme' && (product.Type.includes('Homme') || product.Type.includes('Mixte'))) ||
      (currentFilter === 'Femme' && (product.Type.includes('Femme') || product.Type.includes('Mixte')));
    const matchesCategory = !currentCategoryFilter || String(product.Categorie || '').trim() === currentCategoryFilter;
    return matchesAudience && matchesCategory;
  });

  // Appliquer le même tri que sur l'écran
  printData.sort((a, b) => {
    if (currentSort === 'brand') {
      // Tri par marque (colonne ':') en utilisant les données originales
      const brandCompare = (a[':'] || '').localeCompare(b[':'] || '');
      if (brandCompare !== 0) {
        return brandCompare;
      }
      // Si les marques sont identiques, tri par nom original
      return (a.Nom || '').localeCompare(b.Nom || '');
    } else if (currentSort === 'name') {
      // Tri par nom (colonne 'Nom') en utilisant les données originales
      return (a.Nom || '').localeCompare(b.Nom || '');
    } else if (currentSort === 'number') {
      // Tri par numéro (colonne 'n°')
      // Convertir les numéros en nombres pour un tri correct
      const numA = parseInt(a['n°']) || 0;
      const numB = parseInt(b['n°']) || 0;
      return numA - numB;
    }
    return 0;
  });

  // Créer une fenêtre temporaire pour l'impression
  const printWindow = window.open('', '_blank');

  // Récupérer le nombre actuel de cartes par ligne
  const cardsPerRow = document.documentElement.style.getPropertyValue('--cards-per-row') || '2';

  // Générer le HTML pour l'impression
  let printHTML = `
    <!DOCTYPE html>
    <html lang="fr">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Impression Catalogue Madame Parfum</title>
      <style>
        @media print {
          @page {
            size: A4;
            margin: 1cm;
          }
        }

        body {
          font-family: Arial, sans-serif;
          margin: 0;
          padding: 0.5cm;
        }

        .print-grid {
          display: grid;
          grid-template-columns: repeat(${cardsPerRow}, 1fr);
          gap: 15px;
          page-break-inside: avoid;
        }

        .product-card {
          background-color: white;
          border: 1px solid #eee;
          border-radius: 15px;
          overflow: hidden;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
          display: flex;
          flex-direction: column;
          text-align: center;
          page-break-inside: avoid;
          page-break-after: auto;
          min-width: 0; /* Empêche les éléments de déborder */
        }

        .card-header {
          background: linear-gradient(135deg, #f2b705, #d9371c);
          padding: 10px 0;
          color: white;
          font-weight: bold;
          text-transform: uppercase;
        }

        .card-image-container {
          height: 180px;
          display: flex;
          justify-content: center;
          align-items: center;
          padding: 10px;
          overflow: hidden;
          position: relative;
        }

        .card-actions,
        .add-to-cart-btn,
        .view-notes-btn {
          display: none !important;
        }

        .card-image {
          max-width: 100%;
          max-height: 100%;
          object-fit: contain;
          border-radius: 5px;
        }

        .product-number {
          position: absolute;
          top: 15px;
          right: 15px;
          background-color: rgba(217, 55, 28, 0.8);
          color: white;
          font-size: 0.9em;
          font-weight: bold;
          padding: 3px 8px;
          border-radius: 10px;
          z-index: 2;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        }

        .product-number.Homme {
          background-color: #003366; /* Bleu ciel */
          color: white;
        }

        .product-number.Femme {
          background-color: #b56576; /* Rose */
          color: white;
        }

        .product-number.Mixte {
          background-color: #355e3b; /* Violet */
          color: white;
        }

        .product-number.Enfant {
          background-color: #808080; /* Gris */
          color: white;
        }

        .card-content {
          padding: 15px;
          flex-grow: 1;
          text-align: left;
        }

        .card-content h3 {
          font-size: 1.4em;
          color: #d9371c;
          margin-top: 0;
          margin-bottom: 5px;
          text-transform: uppercase;
        }

        .card-content p {
          margin: 3px 0;
          font-size: 0.95em;
        }

        .card-footer {
          padding: 15px;
          border-top: 1px dashed #eee;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 10px;
        }

        .price {
          font-size: 1.3em;
          color: #d9371c;
          font-weight: bold;
        }

        .price-circle {
          display: inline-flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          width: 64px;
          height: 64px;
          border-radius: 50%;
          background-color: #d9371c;
          color: white;
          text-align: center;
          font-weight: bold;
          font-size: 1.1em;
          line-height: 1.1;
          margin-left: 10px;
          flex-shrink: 0;
        }

        .product-type-tag {
          display: inline-block;
          padding: 4px 10px;
          border-radius: 15px;
          font-size: 0.85em;
          font-weight: bold;
          color: white;
          margin-bottom: 10px;
          text-transform: uppercase;
        }

        .product-type-tag.Homme {
          background-color: #3498db; /* Bleu */
        }

        .product-type-tag.Femme {
          background-color: #e91e63; /* Rose */
        }

        .product-type-tag.Mixte,
        .product-type-tag.Enfant {
          background-color: #9b59b6; /* Violet */
        }

        /* Styles pour les options de taille */
        .size-selector {
          position: absolute;
          bottom: 15px;
          right: 15px;
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          gap: 5px;
          z-index: 3;
        }

        .size-option {
          background-color: #f8f8f8;
          border: 1px solid #ddd;
          border-radius: 15px;
          padding: 5px 10px;
          font-size: 0.8em;
          display: flex;
          flex-direction: column;
          align-items: center;
          min-width: 60px;
        }

        .size-option.selected {
          background-color: #d9371c;
          color: white;
          border-color: #d9371c;
        }

        .size-option .size-value {
          font-weight: bold;
        }

        @media print {
          .page-break {
            page-break-before: always;
          }
        }
      </style>
    </head>
    <body>
      <h1 style="text-align: center; color: #d9371c; font-size: 2em; margin-bottom: 20px;">Catalogue Madame Parfum</h1>
      <div class="print-grid">`;

  // Générer les cartes pour l'impression en utilisant les données triées
  printData.forEach((product) => {
    printHTML += createCardHTML(product);
  });

  printHTML += `
      </div>
    </body>
    </html>`;

  // Écrire le HTML dans la fenêtre d'impression
  printWindow.document.write(printHTML);
  printWindow.document.close();

  // Attendre un court délai pour que le rendu soit terminé, puis imprimer
  printWindow.onload = function () {
    printWindow.print();
  };
}

// Fonction pour mettre à jour le prix affiché en fonction de la sélection
function updatePriceDisplay(cardElement, selectedSize, selectedPrice) {
  const priceValueElement = cardElement.querySelector('.price-value');
  const publicPriceValueElement = cardElement.querySelector('.public-price-value');
  const publicPriceLabelElement = cardElement.querySelector('.public-price-label');

  if (priceValueElement) {
    priceValueElement.textContent = selectedPrice;
  }

  // Mettre à jour le prix public proportionnellement si disponible
  if (publicPriceValueElement && publicPriceLabelElement) {
    // Récupérer le prix public 100ml à partir de l'attribut de données ou du label
    const originalPublicPrice100ml = cardElement.getAttribute('data-public-price-100ml');
    if (originalPublicPrice100ml) {
      // Extraire la taille sélectionnée (ex: "50ml" -> 50)
      const sizeValue = parseInt(selectedSize.replace(/\s+/g, '').replace('ml', ''));

      // Convertir le prix public 100ml en nombre
      const publicPrice100mlValue = parseFloat(originalPublicPrice100ml.replace(' €', '').replace(',', '.'));

      // Calculer le prix public proportionnellement
      if (!isNaN(publicPrice100mlValue) && !isNaN(sizeValue)) {
        const calculatedPrice = (publicPrice100mlValue * sizeValue) / 100;
        const formattedPrice = calculatedPrice.toFixed(2).replace('.', ',') + ' €';
        publicPriceValueElement.textContent = formattedPrice;
      }
    }
  }
}

// Fonction pour gérer les événements de sélection de taille
function attachSizeSelectionEvents() {
  // Détacher les événements précédents pour éviter les doublons
  document.querySelectorAll('.size-option').forEach((option) => {
    option.removeEventListener('click', handleSizeSelection);
    option.addEventListener('click', handleSizeSelection);
  });
}

// Gestionnaire d'événement pour la sélection de taille
function handleSizeSelection(event) {
  const sizeOption = event.currentTarget;
  const cardElement = sizeOption.closest('.product-card');

  // Désélectionner toutes les options de taille dans cette carte
  cardElement.querySelectorAll('.size-option').forEach((option) => {
    option.classList.remove('selected');
  });

  // Sélectionner l'option cliquée
  sizeOption.classList.add('selected');

  // Récupérer les données de l'option sélectionnée
  const selectedSize = sizeOption.getAttribute('data-size');
  const selectedPrice = sizeOption.getAttribute('data-price');
  const selectedReference = sizeOption.getAttribute('data-ref-code');
  const selectedImageUrl = sizeOption.getAttribute('data-image-url') || cardElement.getAttribute('data-default-image-url');

  // Mettre à jour le prix affiché
  updatePriceDisplay(cardElement, selectedSize, selectedPrice);

  if (selectedReference) {
    const referenceElement = cardElement.querySelector('[data-product-reference]');
    if (referenceElement) referenceElement.textContent = `n° ${selectedReference}`;
  }

  // Une variante peut fournir sa propre image ; sinon l'image produit reste affichée.
  if (selectedImageUrl) {
    const image = cardElement.querySelector('.card-image');
    if (image) image.src = selectedImageUrl;
    cardElement.setAttribute('data-image-url', selectedImageUrl);
  }
}

// Initialisation : Charger les données du CSV et afficher les produits
loadCSVData();

// Attacher les événements de sélection de taille après le chargement des produits
document.addEventListener('DOMContentLoaded', function () {
  // S'assurer que les boutons de filtre et le select de tri sont correctement initialisés
  // Activer le bouton de tri "Trier par Marque" par défaut
  const brandSortBtn = document.querySelector('.sort-btn[data-sort="brand"]');
  if (brandSortBtn) {
    brandSortBtn.classList.add('active');
  }

  // Mettre à jour le select de tri dans la bottom bar
  if (bottomSortSelect) {
    bottomSortSelect.value = 'brand';
  }

  // Utiliser une MutationObserver pour détecter les changements dans la grille
  const grid = document.getElementById('product-grid');
  if (grid) {
    const observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        if (mutation.type === 'childList') {
          // Attacher les événements aux nouvelles cartes ajoutées
          setTimeout(() => {
            attachSizeSelectionEvents();
          }, 100); // Petit délai pour s'assurer que le DOM est complètement mis à jour
        }
      });
    });

    observer.observe(grid, { childList: true, subtree: true });
  }

  // Ajouter la fonctionnalité de recherche
  const searchInput = document.querySelector('.search-input');
  const notesFilterToggle = document.getElementById('notesFilterToggle');
  const notesFilterPanel = document.getElementById('notesFilterPanel');
  const notesFilterList = document.getElementById('notesFilterList');
  const clearNotesFiltersBtn = document.getElementById('clearNotesFilters');
  const categoryFilterToggle = document.getElementById('categoryFilterToggle');
  const categoryFilterPanel = document.getElementById('categoryFilterPanel');
  const categoryFilterList = document.getElementById('categoryFilterList');
  const clearCategoryFilterBtn = document.getElementById('clearCategoryFilter');
  const categoryFilterWrap = categoryFilterToggle?.closest('.category-filter-wrap');
  const sortMenuToggle = document.getElementById('sortMenuToggle');
  const sortMenuPanel = document.getElementById('sortMenuPanel');
  const sortMenuList = sortMenuPanel?.querySelector('.sort-menu-list');
  const sortMenuWrap = sortMenuToggle?.closest('.sort-menu-wrap');

  if (searchInput) {
    // Recherche debounced pour éviter les appels trop fréquents
    const debouncedSearch = debounce(function (query) {
      performSearch(query);
    }, 300);

    searchInput.addEventListener('input', function () {
      debouncedSearch(this.value);
    });
  }

  if (notesFilterToggle && notesFilterPanel) {
    notesFilterToggle.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      const isOpen = notesFilterPanel.classList.toggle('open');
      notesFilterToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      notesFilterPanel.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    });
  }

  if (notesFilterList) {
    notesFilterList.addEventListener('change', function () {
      selectedNoteFilters = new Set(getSelectedNotesFromUI());
      updateNotesFilterButtonState();
      renderProducts();
    });
  }

  if (clearNotesFiltersBtn) {
    clearNotesFiltersBtn.addEventListener('click', function () {
      selectedNoteFilters.clear();
      if (notesFilterList) {
        notesFilterList.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
          checkbox.checked = false;
        });
      }
      updateNotesFilterButtonState();
      renderProducts();
    });
  }

  if (categoryFilterToggle && categoryFilterPanel) {
    categoryFilterToggle.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      const isOpen = categoryFilterPanel.classList.toggle('open');
      categoryFilterToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      categoryFilterPanel.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    });
  }

  if (categoryFilterList) {
    categoryFilterList.addEventListener('click', function (event) {
      const categoryOption = event.target.closest('.category-filter-option');
      if (!categoryOption) return;

      currentCategoryFilter = categoryOption.getAttribute('data-category') || '';
      buildCategoryFilterList();
      updateCategoryFilterButtonState();
      renderProducts();
      categoryFilterPanel?.classList.remove('open');
      categoryFilterPanel?.setAttribute('aria-hidden', 'true');
      categoryFilterToggle?.setAttribute('aria-expanded', 'false');
    });
  }

  if (clearCategoryFilterBtn) {
    clearCategoryFilterBtn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      clearCategoryFilter();
      renderProducts();
    });
  }

  if (sortMenuToggle && sortMenuPanel) {
    sortMenuToggle.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      const isOpen = sortMenuPanel.classList.toggle('open');
      sortMenuToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      sortMenuPanel.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    });
  }

  if (sortMenuList) {
    sortMenuList.addEventListener('click', function (event) {
      const sortOption = event.target.closest('.sort-menu-option');
      if (!sortOption) return;

      currentSort = sortOption.getAttribute('data-sort') || 'brand';
      updateSortMenuState();
      renderProducts();
      sortMenuPanel?.classList.remove('open');
      sortMenuPanel?.setAttribute('aria-hidden', 'true');
      sortMenuToggle?.setAttribute('aria-expanded', 'false');
    });
  }

  document.addEventListener('click', function (event) {
    const clickedNotesFilter = notesFilterPanel?.contains(event.target) || notesFilterToggle?.contains(event.target);
    if (notesFilterPanel && notesFilterToggle && !clickedNotesFilter) {
      notesFilterPanel.classList.remove('open');
      notesFilterPanel.setAttribute('aria-hidden', 'true');
      notesFilterToggle.setAttribute('aria-expanded', 'false');
    }

    if (categoryFilterPanel && categoryFilterToggle && categoryFilterWrap && !categoryFilterWrap.contains(event.target)) {
      categoryFilterPanel.classList.remove('open');
      categoryFilterPanel.setAttribute('aria-hidden', 'true');
      categoryFilterToggle.setAttribute('aria-expanded', 'false');
    }

    if (sortMenuPanel && sortMenuToggle && sortMenuWrap && !sortMenuWrap.contains(event.target)) {
      sortMenuPanel.classList.remove('open');
      sortMenuPanel.setAttribute('aria-hidden', 'true');
      sortMenuToggle.setAttribute('aria-expanded', 'false');
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (notesFilterPanel) {
        notesFilterPanel.classList.remove('open');
        notesFilterToggle?.setAttribute('aria-expanded', 'false');
        notesFilterPanel.setAttribute('aria-hidden', 'true');
      }
      if (categoryFilterPanel) {
        categoryFilterPanel.classList.remove('open');
        categoryFilterToggle?.setAttribute('aria-expanded', 'false');
        categoryFilterPanel.setAttribute('aria-hidden', 'true');
      }
      if (sortMenuPanel) {
        sortMenuPanel.classList.remove('open');
        sortMenuToggle?.setAttribute('aria-expanded', 'false');
        sortMenuPanel.setAttribute('aria-hidden', 'true');
      }
    }
  });

  updateSortMenuState();
});

// Fonction de recherche
function performSearch(query) {
  currentSearchQuery = query.toLowerCase().trim();
  renderProducts();
}

// Fonction pour attacher les événements d'ajout au panier
document.addEventListener('DOMContentLoaded', function () {
  // Attacher les événements d'ajout au panier
  attachAddToCartEvents();

  // Attacher l'événement au bouton du panier
  const cartBtn = document.getElementById('cart-btn');
  if (cartBtn) {
    cartBtn.addEventListener('click', function () {
      if (window.cartManager) {
        window.cartManager.openCart();
      }
    });
  }

  // Mettre à jour l'affichage du panier au chargement de la page
  if (window.cartManager) {
    window.cartManager.updateCartDisplay();
  }

  // Démarrer la vérification périodique des changements dans le panier
  startCartChangeMonitoring();
});

// Fonction pour démarrer la vérification périodique des changements dans le panier
function startCartChangeMonitoring() {
  // Vérifier les changements toutes les 2 secondes
  setInterval(() => {
    if (window.cartManager) {
      window.cartManager.checkCartChanges();
    }
  }, 2000);
}

function attachAddToCartEvents() {
  // Utiliser event delegation pour gérer les boutons ajoutés dynamiquement
  document.getElementById('product-grid').addEventListener('click', function (e) {
    if (e.target.closest('.add-to-cart-btn')) {
      e.preventDefault();
      e.stopPropagation();

      const addToCartBtn = e.target.closest('.add-to-cart-btn');
      const productNumber = addToCartBtn.getAttribute('data-product-number');
      const productCard = addToCartBtn.closest('.product-card');

      // Récupérer les informations du produit
      const product = {
        'n°': productCard.getAttribute('data-product-number'),
        ':': productCard.getAttribute('data-brand'),
        Nom: productCard.getAttribute('data-name'),
        Gamme: productCard.getAttribute('data-gamme'),
        Type: productCard.getAttribute('data-type'),
        'Lien Image': productCard.getAttribute('data-image-url'),
        selectedSize: 'N/A', // On récupérera la taille sélectionnée
        selectedPrice: 'N/A', // On récupérera le prix sélectionné
      };

      // Trouver la taille sélectionnée dans la carte
      const selectedSizeOption = productCard.querySelector('.size-option.selected');
      if (selectedSizeOption) {
        product.selectedSize = selectedSizeOption.getAttribute('data-size');
        product.selectedPrice = selectedSizeOption.getAttribute('data-price');
      } else {
        // Si aucune taille n'est sélectionnée, prendre la première disponible
        const firstSizeOption = productCard.querySelector('.size-option');
        if (firstSizeOption) {
          product.selectedSize = firstSizeOption.getAttribute('data-size');
          product.selectedPrice = firstSizeOption.getAttribute('data-price');
        } else {
          // Si aucune taille n'est disponible, utiliser les valeurs par défaut
          const priceValueElement = productCard.querySelector('.price-value');
          if (priceValueElement) {
            product.selectedPrice = priceValueElement.textContent;
          }
        }
      }

      // Ajouter au panier
      if (window.cartManager) {
        window.cartManager.addToCart(product);

        // Animation d'ajout
        addToCartAnimation(addToCartBtn);

        // Mettre à jour la mise en évidence de la carte
        updateCardHighlight(productCard, product['n°'], product.selectedSize);
      }
      return;
    }

    if (e.target.closest('.view-notes-btn')) {
      e.preventDefault();
      e.stopPropagation();

      const notesButton = e.target.closest('.view-notes-btn');
      const productCard = notesButton.closest('.product-card');
      openNotesPopup(productCard, notesButton.getAttribute('data-notes'));
    }
  });
}

function openNotesPopup(productCard, notesFromButton = '') {
  const popup = document.getElementById('notesPopup');
  const popupTitle = document.getElementById('notesPopupTitle');
  const popupBrand = document.getElementById('notesPopupBrand');
  const popupImage = document.getElementById('notesPopupImage');
  const popupNotes = document.getElementById('notesPopupNotes');
  const closeBtn = document.getElementById('closeNotesPopup');

  if (!popup || !popupTitle || !popupBrand || !popupImage || !popupNotes) {
    return;
  }

  const productName = productCard.getAttribute('data-name') || 'Parfum';
  const brandName = productCard.getAttribute('data-brand') || '';
  const imageUrl = productCard.getAttribute('data-image-url') || '';
  const notes = notesFromButton || productCard.getAttribute('data-notes') || '';

  popupTitle.textContent = transformWord(capitalizeWords(productName));
  popupBrand.textContent = brandName ? transformWord(brandName.toUpperCase()) : '';
  popupImage.src = imageUrl;
  popupImage.alt = productName;
  popupNotes.innerHTML = formatNotesMarkup(notes);
  popup.classList.add('show');

  if (closeBtn && !closeBtn.dataset.notesBound) {
    closeBtn.addEventListener('click', () => {
      popup.classList.remove('show');
    });
    closeBtn.dataset.notesBound = 'true';
  }

  if (!popup.dataset.notesBound) {
    popup.addEventListener('click', function (event) {
      if (event.target === popup) {
        popup.classList.remove('show');
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        popup.classList.remove('show');
      }
    });

    popup.dataset.notesBound = 'true';
  }
}

// Fonction pour animer l'ajout au panier
function addToCartAnimation(btn) {
  btn.style.transform = 'scale(0.9)';
  btn.style.backgroundColor = '#4CAF50';

  setTimeout(() => {
    btn.style.transform = 'scale(1)';
    btn.style.backgroundColor = 'var(--color-secondary)';
  }, 300);
}

// Fonction pour mettre à jour la mise en évidence de la carte
function updateCardHighlight(card, productNumber, selectedSize) {
  // Vérifier si le produit avec cette taille est dans le panier
  if (window.cartManager && window.cartManager.cart) {
    const isInCart = window.cartManager.cart.some(
      (item) => item.id === productNumber && item.selectedSize === selectedSize,
    );

    if (isInCart) {
      card.classList.add('in-cart');
    } else {
      card.classList.remove('in-cart');
    }
  }
}

// Fonction pour mettre à jour la mise en évidence de toutes les cartes
function updateAllCardsHighlight() {
  const cards = document.querySelectorAll('.product-card');
  cards.forEach((card) => {
    const productNumber = card.getAttribute('data-product-number');
    // Pour chaque taille disponible dans la carte, vérifier si elle est dans le panier
    const sizeOptions = card.querySelectorAll('.size-option');
    let isAnySizeInCart = false;

    if (sizeOptions.length > 0) {
      // Vérifier chaque taille disponible
      sizeOptions.forEach((option) => {
        const size = option.getAttribute('data-size');
        if (window.cartManager && window.cartManager.cart) {
          const isInCart = window.cartManager.cart.some(
            (item) => item.id === productNumber && item.selectedSize === size,
          );
          if (isInCart) {
            isAnySizeInCart = true;
          }
        }
      });
    } else {
      // Si aucune taille spécifique n'est disponible, vérifier avec le prix affiché
      if (window.cartManager && window.cartManager.cart) {
        const isInCart = window.cartManager.cart.some((item) => item.id === productNumber);
        if (isInCart) {
          isAnySizeInCart = true;
        }
      }
    }

    if (isAnySizeInCart) {
      card.classList.add('in-cart');
    } else {
      card.classList.remove('in-cart');
    }
  });
}

// Mettre à jour la fonction renderProducts pour inclure la mise en évidence et réutiliser les éléments DOM
function renderProducts(filteredData = null) {
  // Si aucun filteredData n'est passé, utiliser tous les produits
  if (filteredData === null) {
    filteredData = perfumeData.filter((product) => applyActiveFilters(product));
  } else {
    filteredData = filteredData.filter((product) => applyActiveFilters(product));
  }

  // Créer les éléments DOM une seule fois si nécessaire
  if (productCardElements.length === 0) {
    perfumeData.forEach((product) => {
      const cardHTML = createCardHTML(product);
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = cardHTML;
      const cardElement = tempDiv.firstElementChild;
      productCardElements.push({ product: product, element: cardElement });
    });
  }

  // 2. Tri (par marque, nom ou numéro)
  filteredData.sort((a, b) => {
    if (currentSort === 'brand') {
      // Tri par marque (colonne ':') en utilisant les données originales
      const brandCompare = (a[':'] || '').localeCompare(b[':'] || '');
      if (brandCompare !== 0) {
        return brandCompare;
      }
      // Si les marques sont identiques, tri par nom original
      return (a.Nom || '').localeCompare(b.Nom || '');
    } else if (currentSort === 'name') {
      // Tri par nom (colonne 'Nom') en utilisant les données originales
      return (a.Nom || '').localeCompare(b.Nom || '');
    } else if (currentSort === 'number') {
      // Tri par numéro (colonne 'n°')
      // Convertir les numéros en nombres pour un tri correct
      const numA = parseInt(a['n°']) || 0;
      const numB = parseInt(b['n°']) || 0;
      return numA - numB;
    }
    return 0;
  });

  // 3. Affichage par catégorie, en réutilisant les éléments DOM existants.
  const productsByCategory = new Map();
  filteredData.forEach((product) => {
    const category = String(product.Categorie || '').trim() || 'Autres fragrances';
    if (!productsByCategory.has(category)) productsByCategory.set(category, []);
    productsByCategory.get(category).push(product);
  });

  const cardByProduct = new Map(productCardElements.map((item) => [item.product, item.element]));
  const categoryCollator = new Intl.Collator('fr', { sensitivity: 'base' });

  grid.innerHTML = ''; // Vider la grille
  [...productsByCategory.entries()]
    .sort(([firstCategory], [secondCategory]) => categoryCollator.compare(firstCategory, secondCategory))
    .forEach(([category, products]) => {
      const section = document.createElement('section');
      section.className = 'category-section';

      const heading = document.createElement('div');
      heading.className = 'category-heading';
      const title = document.createElement('h2');
      title.textContent = category;
      const rule = document.createElement('span');
      rule.setAttribute('aria-hidden', 'true');
      heading.append(title, rule);

      const categoryGrid = document.createElement('div');
      categoryGrid.className = 'category-product-grid';
      products.forEach((product) => {
        const card = cardByProduct.get(product);
        if (card) categoryGrid.appendChild(card);
      });

      section.append(heading, categoryGrid);
      grid.appendChild(section);
    });

  buildNotesFilterList(getNoteCounts(filteredData));
  updateNotesFilterButtonState();

  // Attacher les événements de sélection de taille après le rendu
  setTimeout(() => {
    attachSizeSelectionEvents();
    // Mettre à jour les mises en évidence après le rendu
    updateAllCardsHighlight();
  }, 100);
}

// Popup functionality
document.addEventListener('DOMContentLoaded', function () {
  // Small timeout to ensure all elements are loaded
  setTimeout(() => {
    const popup = document.getElementById('welcomePopup');
    const closeBtn = document.getElementById('closePopup');
    const ctaButton = document.querySelector('.checkout-btn');

    if (!popup) {
      console.error('Popup element not found!');
      return;
    }

    // Check if user has visited before using localStorage
    const hasVisited = localStorage.getItem('hasVisited');

    // Show popup on first visit only
    if (!hasVisited) {
      // Small delay to ensure page is loaded before showing popup
      setTimeout(() => {
        popup.classList.add('show');
      }, 500);
    }

    // Close popup when clicking the close button
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        popup.classList.remove('show');
      });
    }

    // Close popup when clicking outside the content
    popup.addEventListener('click', function (e) {
      if (e.target === popup) {
        popup.classList.remove('show');
      }
    });

    // Handle CTA button click
    if (ctaButton) {
      ctaButton.addEventListener('click', function (e) {
        // Close the popup when CTA is clicked
        popup.classList.remove('show');
        // Mark as visited only after CTA is clicked
        localStorage.setItem('hasVisited', 'true');
      });
    }
  }, 100); // Even shorter delay to ensure elements are ready
});
