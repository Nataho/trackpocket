import { buildTheme, tokensToStyleObject } from '/shared/theme.js';
import { parseRecountCents } from '/shared/recount-amount.js';
import { initBalanceCharts } from '/chart.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function csrfToken() {
  return $('meta[name="csrf-token"]')?.getAttribute('content') || '';
}

/* ---------- Toasts ---------- */

function dismissToast(toast) {
  if (!toast || toast.dataset.leaving === '1') return;
  toast.dataset.leaving = '1';
  toast.style.opacity = '0';
  toast.style.transform = 'translateY(8px)';
  window.setTimeout(() => toast.remove(), 220);
}

function wireToast(toast) {
  if (!toast) return;
  const close = $('[data-toast-close]', toast);
  close?.addEventListener('click', () => dismissToast(toast));
  window.setTimeout(() => dismissToast(toast), 5200);
}

function showToast(message, type = 'success') {
  const region = $('.toast-region');
  if (!region) return;
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  const copy = document.createElement('span');
  copy.className = 'toast-message';
  copy.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×';
  close.addEventListener('click', () => dismissToast(toast));
  toast.append(copy, close);
  region.append(toast);
  wireToast(toast);
}

$$('[data-toast]').forEach(wireToast);

try {
  const pending = sessionStorage.getItem('tp_flash');
  if (pending) {
    sessionStorage.removeItem('tp_flash');
    const parsed = JSON.parse(pending);
    if (parsed?.message) window.setTimeout(() => showToast(parsed.message, parsed.type || 'success'), 250);
  }
} catch {
  // Session storage can be unavailable in private modes.
}

/* ---------- Confirmation dialog ---------- */

const confirmDialog = $('#confirm-dialog');
const confirmMessage = $('#confirm-message');
let pendingConfirm = null;

function askConfirm(message, action) {
  if (!confirmDialog || typeof confirmDialog.showModal !== 'function') {
    if (window.confirm(message)) action();
    return;
  }
  if (confirmMessage) confirmMessage.textContent = message;
  pendingConfirm = action;
  confirmDialog.showModal();
}

confirmDialog?.addEventListener('close', () => {
  if (confirmDialog.returnValue === 'confirm' && pendingConfirm) {
    const action = pendingConfirm;
    pendingConfirm = null;
    action();
  } else {
    pendingConfirm = null;
  }
});

confirmDialog?.addEventListener('click', (event) => {
  if (event.target === confirmDialog) confirmDialog.close('cancel');
});

document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.dataset.confirmed === '1') {
    delete form.dataset.confirmed;
    return;
  }
  const message = form.dataset.confirm || event.submitter?.dataset.confirm;
  if (!message) return;
  event.preventDefault();
  const submitter = event.submitter;
  askConfirm(message, () => {
    form.dataset.confirmed = '1';
    if (submitter) form.requestSubmit(submitter);
    else form.requestSubmit();
  });
});

/* ---------- Password reveal ---------- */

$$('[data-toggle-password]').forEach((button) => {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.togglePassword);
    if (!input) return;
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    button.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    button.classList.toggle('is-showing', !showing);
  });
});

/* ---------- Hide total balance ---------- */

const totalToggle = $('[data-toggle-total]');

if (totalToggle) {
  const totalAmount = $('[data-total-amount]');
  const totalMask = $('[data-total-mask]');

  function setTotalHidden(hidden, persist) {
    totalToggle.classList.toggle('is-hidden', hidden);
    totalToggle.setAttribute('aria-pressed', hidden ? 'true' : 'false');
    const label = hidden ? 'Show total balance' : 'Hide total balance';
    totalToggle.setAttribute('aria-label', label);
    totalToggle.title = label;
    if (totalAmount) totalAmount.hidden = hidden;
    if (totalMask) totalMask.hidden = !hidden;
    if (!persist) return;
    try {
      const secure = location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = hidden
        ? `tp_hide_total=1; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
        : `tp_hide_total=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    } catch {
      // Cookies may be unavailable; the toggle still works for this page.
    }
  }

  totalToggle.addEventListener('click', () => {
    setTotalHidden(!totalToggle.classList.contains('is-hidden'), true);
  });

  setTotalHidden(totalToggle.getAttribute('aria-pressed') === 'true', false);
}

/* ---------- Photo helpers ---------- */

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_DIMENSION = 1800;

function clipboardImageFiles(event) {
  const items = event.clipboardData?.items;
  if (!items) return [];
  const files = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item.kind === 'file' && /^image\//i.test(item.type)) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file could not be read as an image.'));
    };
    image.src = url;
  });
}

async function compressImage(file) {
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
    throw new Error('Use a JPEG, PNG, or WebP photo.');
  }
  const image = await loadImage(file);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) throw new Error('That photo could not be read.');

  const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
  let canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  let quality = 0.84;
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  while (blob && blob.size > MAX_UPLOAD_BYTES && quality > 0.38) {
    quality -= 0.08;
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  }

  if (!blob || blob.size > MAX_UPLOAD_BYTES) {
    const smaller = document.createElement('canvas');
    const tinyScale = 0.65;
    smaller.width = Math.max(1, Math.round(canvas.width * tinyScale));
    smaller.height = Math.max(1, Math.round(canvas.height * tinyScale));
    const smallContext = smaller.getContext('2d');
    smallContext.fillStyle = '#ffffff';
    smallContext.fillRect(0, 0, smaller.width, smaller.height);
    smallContext.drawImage(canvas, 0, 0, smaller.width, smaller.height);
    blob = await new Promise((resolve) => smaller.toBlob(resolve, 'image/jpeg', 0.7));
  }

  if (!blob || blob.size > MAX_UPLOAD_BYTES) {
    throw new Error('That photo is still over 5 MB after compression.');
  }

  return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`, {
    type: 'image/jpeg',
    lastModified: Date.now()
  });
}

function setSubmitting(form, busy, label = '') {
  const button = $('[data-submit-button]', form) || $('button[type="submit"]', form);
  if (!button) return;
  if (busy) {
    button.dataset.originalLabel = button.innerHTML;
    button.disabled = true;
    button.innerHTML = label || 'Saving…';
  } else {
    button.disabled = false;
    if (button.dataset.originalLabel) {
      button.innerHTML = button.dataset.originalLabel;
      delete button.dataset.originalLabel;
    }
  }
}

function formError(form, message) {
  let box = $('[data-form-error]', form);
  if (!box) {
    box = document.createElement('div');
    box.className = 'alert alert--error';
    box.dataset.formError = '1';
    box.setAttribute('role', 'alert');
    box.textContent = message;
    form.prepend(box);
  } else {
    box.textContent = message;
  }
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function uploadPhotos(recordId, photos) {
  let failures = 0;
  for (const photo of photos) {
    try {
      const response = await fetch(`/records/${recordId}/photos`, {
        method: 'POST',
        headers: {
          'Content-Type': photo.type || 'application/octet-stream',
          'X-CSRF-Token': csrfToken(),
          Accept: 'application/json'
        },
        body: photo
      });
      if (!response.ok) {
        failures += 1;
        const payload = await response.json().catch(() => null);
        console.warn(payload?.error || 'Photo upload failed.');
      }
    } catch {
      failures += 1;
    }
  }
  return failures;
}

/* ---------- Wallet logos ---------- */

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

async function prepareLogo(file) {
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
    throw new Error('Use a PNG, JPG, or WebP image.');
  }
  if (file.size > 15 * 1024 * 1024) throw new Error('That logo file is too large.');
  const image = await loadImage(file);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) throw new Error('That image could not be read.');

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const scale = Math.min(size / width, size / height);
  const drawWidth = Math.max(1, Math.round(width * scale));
  const drawHeight = Math.max(1, Math.round(height * scale));
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    Math.round((size - drawWidth) / 2),
    Math.round((size - drawHeight) / 2),
    drawWidth,
    drawHeight
  );

  let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.92));
  if (!blob) throw new Error('Could not process that image.');
  if (blob.size > MAX_LOGO_BYTES) throw new Error('That logo is too large after resizing.');
  return blob;
}

async function uploadWalletLogo(walletId, blob) {
  const response = await fetch(`/wallets/${walletId}/logo`, {
    method: 'POST',
    headers: {
      'Content-Type': blob.type || 'image/png',
      'X-CSRF-Token': csrfToken(),
      Accept: 'application/json'
    },
    body: blob
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || 'The logo could not be uploaded.');
  }
  return payload;
}

const walletAddForm = $('[data-wallet-add-form]');

if (walletAddForm) {
  const input = $('[data-add-logo-input]', walletAddForm);
  const choose = $('[data-add-logo-choose]', walletAddForm);
  const clear = $('[data-add-logo-clear]', walletAddForm);
  const preview = $('[data-add-logo-preview]', walletAddForm);
  const defaultPreview = preview?.innerHTML || '';
  let logoFile = null;
  let previewUrl = null;

  function clearPickedLogo() {
    logoFile = null;
    if (input) input.value = '';
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    if (preview) {
      preview.classList.remove('has-logo');
      preview.innerHTML = defaultPreview;
    }
    if (clear) clear.hidden = true;
  }

  choose?.addEventListener('click', () => input?.click());

  input?.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      input.value = '';
      showToast('Use a PNG, JPG, or WebP image.', 'error');
      return;
    }
    logoFile = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    if (preview) {
      preview.classList.add('has-logo');
      preview.replaceChildren();
      const image = document.createElement('img');
      image.src = previewUrl;
      image.alt = 'Selected logo';
      preview.append(image);
    }
    if (clear) clear.hidden = false;
  });

  clear?.addEventListener('click', clearPickedLogo);

  walletAddForm.addEventListener('submit', async (event) => {
    if (!logoFile) return;
    event.preventDefault();
    setSubmitting(walletAddForm, true, 'Adding wallet…');
    try {
      const logo = await prepareLogo(logoFile);
      const body = new URLSearchParams(new FormData(walletAddForm));
      const response = await fetch(walletAddForm.action, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-CSRF-Token': csrfToken()
        },
        body
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || 'The wallet could not be added.');
      }
      let message = 'Wallet added.';
      let type = 'success';
      try {
        await uploadWalletLogo(payload.id, logo);
      } catch (error) {
        message = 'Wallet added, but the logo could not be uploaded. Add it from Edit.';
        type = 'error';
        console.warn(error.message);
      }
      try {
        sessionStorage.setItem('tp_flash', JSON.stringify({ type, message }));
      } catch {
        // Storage may be unavailable.
      }
      window.location.href = payload.redirect || '/settings/wallets';
    } catch (error) {
      setSubmitting(walletAddForm, false);
      formError(walletAddForm, error.message || 'Something went wrong while adding the wallet.');
    }
  });
}

$$('[data-wallet-logo]').forEach((editor) => {
  const walletId = editor.dataset.walletId;
  const input = $('[data-wallet-logo-input]', editor);
  const choose = $('[data-wallet-logo-choose]', editor);
  if (!walletId || !input || !choose) return;
  const original = choose.innerHTML;
  const dialog = editor.closest('dialog');
  let busy = false;

  async function saveLogo(file) {
    if (busy || !file) return;
    busy = true;
    choose.disabled = true;
    choose.textContent = 'Uploading…';
    try {
      const logo = await prepareLogo(file);
      await uploadWalletLogo(walletId, logo);
      try {
        sessionStorage.setItem(
          'tp_flash',
          JSON.stringify({ type: 'success', message: 'Wallet logo saved.' })
        );
      } catch {
        // Storage may be unavailable.
      }
      window.location.reload();
    } catch (error) {
      busy = false;
      choose.disabled = false;
      choose.innerHTML = original;
      showToast(error.message || 'The logo could not be uploaded.', 'error');
    }
  }

  choose.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    saveLogo(file);
  });

  document.addEventListener('paste', (event) => {
    if (!dialog?.open) return;
    const file = clipboardImageFiles(event)[0];
    if (!file) return;
    event.preventDefault();
    saveLogo(file);
  });
});

/* ---------- Wallet edit modal ---------- */

$$('[data-wallet-edit]').forEach((button) => {
  button.addEventListener('click', () => {
    const dialog = document.getElementById(`wallet-edit-${button.dataset.walletEdit}`);
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    $('[data-wallet-edit-input]', dialog)?.focus();
  });
});

$$('dialog.wallet-edit-modal').forEach((dialog) => {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
});

$$('[data-modal-close]').forEach((button) => {
  button.addEventListener('click', () => {
    const dialog = button.closest('dialog');
    if (dialog?.open) dialog.close();
  });
});

/* ---------- Wallet pickers ---------- */

$$('[data-wallet-picker]').forEach((picker) => {
  const select = $('[data-wallet-picker-native]', picker);
  const toggle = $('[data-wallet-picker-toggle]', picker);
  const menu = $('[data-wallet-picker-menu]', picker);
  const error = $('[data-wallet-picker-error]', picker);
  const triggerIcon = $('[data-wallet-picker-icon]', picker);
  const triggerName = $('[data-wallet-picker-name]', picker);
  const triggerMeta = $('[data-wallet-picker-meta]', picker);
  if (!select || !toggle || !menu) return;
  const options = $$('[role="option"]', menu);
  const labelPrefix = toggle.dataset.walletPickerLabel || 'Wallet';
  const label = select.id ? $(`label[for="${CSS.escape(select.id)}"]`) : null;

  picker.classList.add('is-ready');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  toggle.hidden = false;
  if (label) label.htmlFor = toggle.id;

  function currentOption() {
    return options.find((option) => option.dataset.value === select.value) || options[0];
  }

  function syncTrigger() {
    const option = currentOption();
    if (!option) return;
    const sourceIcon = $('.wallet-row-icon', option);
    if (sourceIcon && triggerIcon) {
      triggerIcon.className = sourceIcon.className;
      triggerIcon.innerHTML = sourceIcon.innerHTML;
    }
    const name = $('strong', option)?.textContent || '';
    const meta = $('small', option)?.textContent || '';
    if (triggerName) triggerName.textContent = name;
    if (triggerMeta) triggerMeta.textContent = meta;
    toggle.classList.toggle('is-placeholder', !select.value);
    toggle.setAttribute('aria-label', `${labelPrefix}: ${name}`);
    options.forEach((item) => {
      const isSelected = item === option;
      item.classList.toggle('is-selected', isSelected);
      item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    });
    picker.classList.remove('is-invalid');
    if (error) error.hidden = true;
  }

  function closeMenu(restoreFocus = false) {
    if (!picker.classList.contains('is-open')) return;
    picker.classList.remove('is-open');
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus();
  }

  function openMenu(focusTarget = 'selected') {
    if (picker.classList.contains('is-open')) return;
    $$('[data-wallet-picker].is-open').forEach((other) => {
      if (other === picker) return;
      other.classList.remove('is-open');
      const otherMenu = $('[data-wallet-picker-menu]', other);
      const otherToggle = $('[data-wallet-picker-toggle]', other);
      if (otherMenu) otherMenu.hidden = true;
      otherToggle?.setAttribute('aria-expanded', 'false');
    });
    menu.hidden = false;
    picker.classList.add('is-open');
    toggle.setAttribute('aria-expanded', 'true');
    menu.style.left = '';
    menu.style.top = '';
    menu.style.bottom = '';
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const pad = 12;
    const menuRect = menu.getBoundingClientRect();
    const toggleRect = toggle.getBoundingClientRect();
    let shift = 0;
    if (menuRect.right > viewportWidth - pad) shift -= menuRect.right - (viewportWidth - pad);
    if (menuRect.left + shift < pad) shift += pad - (menuRect.left + shift);
    if (shift) menu.style.left = `${shift}px`;
    if (menuRect.bottom > viewportHeight - pad && toggleRect.top - pad >= menuRect.height) {
      menu.style.top = 'auto';
      menu.style.bottom = 'calc(100% + 5px)';
    }
    const selectedIndex = options.indexOf(currentOption());
    const index =
      focusTarget === 'last'
        ? options.length - 1
        : selectedIndex >= 0
          ? selectedIndex
          : 0;
    options[index]?.focus();
  }

  function choose(value) {
    select.value = value;
    syncTrigger();
    select.dispatchEvent(new Event('change', { bubbles: true }));
    closeMenu(true);
  }

  toggle.addEventListener('click', () => {
    if (picker.classList.contains('is-open')) closeMenu(true);
    else openMenu();
  });

  toggle.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu(event.key === 'ArrowUp' ? 'last' : 'selected');
    } else if (event.key === 'Escape') {
      closeMenu(false);
    }
  });

  menu.addEventListener('keydown', (event) => {
    const index = options.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      options[(index + 1 + options.length) % options.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      options[(index - 1 + options.length) % options.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      options[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      options[options.length - 1]?.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (index >= 0) choose(options[index].dataset.value);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
    }
  });

  options.forEach((option) => {
    option.addEventListener('click', () => choose(option.dataset.value));
  });

  picker.addEventListener('focusout', (event) => {
    if (!picker.contains(event.relatedTarget)) closeMenu(false);
  });

  select.addEventListener('change', syncTrigger);
  select.addEventListener('invalid', (event) => {
    event.preventDefault();
    picker.classList.add('is-invalid');
    if (error) {
      error.textContent = select.dataset.requiredMessage || 'Choose a wallet.';
      error.hidden = false;
    }
    toggle.focus();
  });

  document.addEventListener('pointerdown', (event) => {
    if (picker.classList.contains('is-open') && !picker.contains(event.target)) closeMenu(false);
  });

  syncTrigger();
});

/* ---------- Record form ---------- */

const recordForm = $('[data-record-form]');

if (recordForm) {
  const kindInputs = $$('input[name="kind"]', recordForm);
  const accountLabel = $('[data-account-label]', recordForm);
  const transferField = $('[data-transfer-field]', recordForm);
  const feeField = $('[data-fee-field]', recordForm);
  const categorySection = $('[data-category-section]', recordForm);
  const titleInput = $('[data-title-input]', recordForm);
  const photoInput = $('[data-photo-input]', recordForm);
  const photoDrop = $('[data-photo-drop]', recordForm);
  const previewGrid = $('[data-photo-preview]', recordForm);
  const photoCount = $('[data-photo-count]', recordForm);
  const photoError = $('[data-photo-error]', recordForm);
  const maxPhotos = Number(recordForm.dataset.maxPhotos || 5);

  let selectedPhotos = [];

  function currentKind() {
    return kindInputs.find((input) => input.checked)?.value || 'expense';
  }

  function updateKind() {
    const kind = currentKind();
    const isTransfer = kind === 'transfer';
    if (accountLabel) accountLabel.textContent = kind === 'income' ? 'To wallet' : 'From wallet';
    if (transferField) {
      transferField.hidden = !isTransfer;
      const select = $('select', transferField);
      if (select) select.required = isTransfer;
    }
    if (feeField) feeField.hidden = !isTransfer;
    if (categorySection) categorySection.hidden = isTransfer;
    if (titleInput) {
      titleInput.required = !isTransfer;
      titleInput.placeholder = isTransfer
        ? 'Transfer between wallets'
        : kind === 'income'
          ? 'Where did it come from?'
          : 'What was it for?';
    }
    $$('[data-category-kind]', recordForm).forEach((option) => {
      const optionKind = option.dataset.categoryKind;
      option.hidden = isTransfer || (optionKind !== 'none' && optionKind !== kind);
    });
    const checkedCategory = $('input[name="category_id"]:checked', recordForm);
    if (isTransfer) {
      $$('input[name="category_id"]', recordForm).forEach((input) => {
        input.checked = false;
      });
    } else if (checkedCategory && checkedCategory.closest('[hidden]')) {
      const none = $('input[name="category_id"][value=""]', recordForm);
      if (none) none.checked = true;
    }
  }

  kindInputs.forEach((input) => input.addEventListener('change', updateKind));
  updateKind();

  function renderPhotoPreviews() {
    if (!previewGrid) return;
    previewGrid.innerHTML = '';
    previewGrid.hidden = selectedPhotos.length === 0;
    selectedPhotos.forEach((item, index) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'photo-preview-item';
      const image = document.createElement('img');
      image.src = item.preview;
      image.alt = `Selected photo ${index + 1}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'photo-preview-remove';
      remove.setAttribute('aria-label', 'Remove selected photo');
      remove.innerHTML = '<span aria-hidden="true">×</span>';
      remove.addEventListener('click', () => {
        URL.revokeObjectURL(item.preview);
        selectedPhotos.splice(index, 1);
        renderPhotoPreviews();
      });
      wrapper.append(image, remove);
      previewGrid.append(wrapper);
    });
    if (photoCount) photoCount.textContent = `${selectedPhotos.length} / ${maxPhotos}`;
  }

  function addPhotoFiles(incoming) {
    if (photoError) photoError.hidden = true;
    let added = 0;
    let message = '';
    for (const file of incoming) {
      if (selectedPhotos.length >= maxPhotos) {
        message = `You can add up to ${maxPhotos} photos.`;
        break;
      }
      if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
        message = 'Use JPEG, PNG, or WebP photos.';
        continue;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        message = 'Each photo must be under 5 MB.';
        continue;
      }
      selectedPhotos.push({ file, preview: URL.createObjectURL(file) });
      added += 1;
    }
    renderPhotoPreviews();
    if (message && photoError) {
      photoError.textContent = message;
      photoError.hidden = false;
    }
    if (added) {
      showToast(`${added} photo${added === 1 ? '' : 's'} added.`);
    }
    return added;
  }

  photoDrop?.addEventListener('click', (event) => {
    if (event.target.closest('input')) return;
    photoInput?.click();
  });

  photoInput?.addEventListener('change', () => {
    const incoming = [...(photoInput.files || [])];
    photoInput.value = '';
    if (!incoming.length) return;
    addPhotoFiles(incoming);
  });

  document.addEventListener('paste', (event) => {
    if (!photoInput) return;
    const files = clipboardImageFiles(event);
    if (!files.length) return;
    event.preventDefault();
    addPhotoFiles(files);
  });

  recordForm.addEventListener('submit', async (event) => {
    if (!selectedPhotos.length) return;
    event.preventDefault();
    if (photoError) photoError.hidden = true;
    setSubmitting(recordForm, true, 'Saving record…');

    try {
      const compressed = [];
      for (const item of selectedPhotos) {
        compressed.push(await compressImage(item.file));
      }

      const body = new URLSearchParams(new FormData(recordForm));
      const response = await fetch(recordForm.action, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-CSRF-Token': csrfToken()
        },
        body
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || 'The record could not be saved.');
      }

      setSubmitting(recordForm, true, 'Uploading photos…');
      const failures = await uploadPhotos(payload.id, compressed);
      if (failures) {
        try {
          sessionStorage.setItem(
            'tp_flash',
            JSON.stringify({
              type: 'error',
              message: 'The record was saved, but some photos could not be uploaded. Add them from the record page.'
            })
          );
        } catch {
          // Ignore storage errors.
        }
      }
      window.location.href = payload.redirect;
    } catch (error) {
      setSubmitting(recordForm, false);
      formError(recordForm, error.message || 'Something went wrong while saving.');
    }
  });
}

/* ---------- Add photos from record page ---------- */

const photoForm = $('[data-photo-form]');

if (photoForm) {
  const input = $('[data-photo-input]', photoForm);
  const choose = $('[data-photo-choose]', photoForm);
  const errorBox = $('[data-photo-error]', photoForm);
  const remaining = Number(photoForm.dataset.remaining || 5);
  const originalButtonHtml = choose?.innerHTML || 'Add photos';
  let uploading = false;

  choose?.addEventListener('click', () => input?.click());

  async function uploadPhotoFiles(files) {
    if (uploading || !files.length) return;
    let incoming = [...files];
    if (incoming.length > remaining) {
      incoming = incoming.slice(0, remaining);
      if (errorBox) {
        errorBox.textContent = `You can add ${remaining} more photo${remaining === 1 ? '' : 's'}.`;
        errorBox.hidden = false;
      }
    }
    if (!incoming.length) return;

    uploading = true;
    if (errorBox) errorBox.hidden = true;
    choose.disabled = true;
    choose.textContent = 'Uploading…';

    try {
      const compressed = [];
      for (const file of incoming) {
        if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
          throw new Error('Use JPEG, PNG, or WebP photos.');
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          throw new Error('Each photo must be under 5 MB.');
        }
        compressed.push(await compressImage(file));
      }
      const failures = await uploadPhotos(photoForm.dataset.recordId, compressed);
      if (failures) throw new Error('Some photos could not be uploaded.');
      try {
        sessionStorage.setItem(
          'tp_flash',
          JSON.stringify({
            type: 'success',
            message: `${incoming.length} photo${incoming.length === 1 ? '' : 's'} added.`
          })
        );
      } catch {
        // Storage may be unavailable.
      }
      window.location.reload();
    } catch (error) {
      uploading = false;
      choose.disabled = false;
      choose.innerHTML = originalButtonHtml;
      if (errorBox) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
      }
    }
  }

  input?.addEventListener('change', () => {
    const files = [...(input.files || [])];
    input.value = '';
    uploadPhotoFiles(files);
  });

  document.addEventListener('paste', (event) => {
    const files = clipboardImageFiles(event);
    if (!files.length) return;
    event.preventDefault();
    uploadPhotoFiles(files);
  });
}

/* ---------- Loan form ---------- */

const loanForm = $('[data-loan-form]');

if (loanForm) {
  const moved = $('[data-loan-moved]', loanForm);
  const accountBlock = $('[data-loan-account]', loanForm);
  const accountSelect = accountBlock ? $('select', accountBlock) : null;

  function updateMoved() {
    if (!accountBlock) return;
    accountBlock.hidden = !moved?.checked;
    if (accountSelect) accountSelect.required = Boolean(moved?.checked);
  }

  moved?.addEventListener('change', updateMoved);
  updateMoved();
}

/* ---------- Recount preview ---------- */

const recountForm = $('[data-recount-form]');

if (recountForm) {
  const currentCents = Number(recountForm.dataset.currentCents || 0);
  const walletName = recountForm.dataset.walletName || 'this wallet';
  const input = $('[data-recount-actual]', recountForm);
  const preview = $('[data-recount-preview]', recountForm);
  const label = $('[data-recount-preview-label]', recountForm);
  const amount = $('[data-recount-preview-amount]', recountForm);

  function isRecountExpression(raw) {
    const compact = raw.replace(/[\s\u00a0]/g, '');
    return /[*+]/.test(compact) || /-/.test(compact.slice(1));
  }

  function formatRecountMoney(cents) {
    const value = Number(cents) || 0;
    const sign = value < 0 ? '−' : '';
    return `${sign}₱${new Intl.NumberFormat('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Math.abs(value) / 100)}`;
  }

  function setRecountPreview(text, amountText, tone) {
    if (!preview || !label || !amount) return;
    preview.classList.remove('is-income', 'is-expense', 'is-balanced', 'is-invalid');
    if (tone) preview.classList.add(tone);
    label.textContent = text;
    amount.textContent = amountText;
  }

  function updateRecountPreview() {
    const raw = input?.value.trim() || '';
    if (!raw) {
      setRecountPreview('Enter the actual balance to see the adjustment.', '', 'is-invalid');
      recountForm.dataset.confirm = `Save this recount for ${walletName}?`;
      return;
    }
    let actualCents;
    try {
      actualCents = parseRecountCents(raw);
    } catch {
      setRecountPreview('Enter a valid amount or calculation, like 10*10+5*4.', '', 'is-invalid');
      recountForm.dataset.confirm = `Save this recount for ${walletName}?`;
      return;
    }
    const actualPrefix = isRecountExpression(raw)
      ? `Actual ${formatRecountMoney(actualCents)} · `
      : '';
    const difference = actualCents - currentCents;
    if (difference === 0) {
      recountForm.dataset.confirm =
        `${walletName} already matches ${formatRecountMoney(actualCents)}. ` +
        'Saving will not create an adjustment. Continue?';
      setRecountPreview(
        `${actualPrefix}Tracked balance already matches. Nothing to adjust.`,
        formatRecountMoney(0),
        'is-balanced'
      );
    } else if (difference > 0) {
      recountForm.dataset.confirm =
        `Save recount for ${walletName}? Actual balance ${formatRecountMoney(actualCents)} — ` +
        `this adds an income adjustment of +${formatRecountMoney(difference)}. ` +
        'You can undo it by deleting that adjustment record.';
      setRecountPreview(
        `${actualPrefix}This will add an income adjustment`,
        `+${formatRecountMoney(difference)}`,
        'is-income'
      );
    } else {
      recountForm.dataset.confirm =
        `Save recount for ${walletName}? Actual balance ${formatRecountMoney(actualCents)} — ` +
        `this adds an expense adjustment of ${formatRecountMoney(difference)}. ` +
        'You can undo it by deleting that adjustment record.';
      setRecountPreview(
        `${actualPrefix}This will add an expense adjustment`,
        formatRecountMoney(difference),
        'is-expense'
      );
    }
  }

  input?.addEventListener('input', updateRecountPreview);
  updateRecountPreview();
}

/* ---------- Theme editor ---------- */

const themeForm = $('[data-theme-form]');

if (themeForm) {
  const preview = $('[data-theme-preview]');
  const presetInputs = $$('input[name="preset"]', themeForm);
  const mainInput = $('[data-color-main]', themeForm);
  const accentInput = $('[data-color-accent]', themeForm);
  const actionInput = $('[data-color-action]', themeForm);
  const customBars = $('.preset-bars--custom', themeForm);

  function selectedPreset() {
    return presetInputs.find((input) => input.checked) || presetInputs[0];
  }

  function updateLabels() {
    const labels = {
      main: $('[data-color-main-label]', themeForm),
      accent: $('[data-color-accent-label]', themeForm),
      action: $('[data-color-action-label]', themeForm)
    };
    if (labels.main && mainInput) labels.main.textContent = mainInput.value;
    if (labels.accent && accentInput) labels.accent.textContent = accentInput.value;
    if (labels.action && actionInput) labels.action.textContent = actionInput.value;
  }

  function applyPreview() {
    const preset = selectedPreset()?.value || 'custom';
    const colors = {
      preset,
      main: mainInput?.value,
      accent: accentInput?.value,
      action: actionInput?.value
    };
    let theme;
    try {
      theme = buildTheme(colors);
    } catch {
      return;
    }
    if (preview) {
      const vars = tokensToStyleObject(theme.tokens);
      for (const [key, value] of Object.entries(vars)) preview.style.setProperty(key, value);
    }
    if (customBars && mainInput && accentInput && actionInput) {
      const spans = $$('span', customBars);
      if (spans[0]) spans[0].style.background = mainInput.value;
      if (spans[1]) spans[1].style.background = accentInput.value;
      if (spans[2]) spans[2].style.background = actionInput.value;
    }
    updateLabels();
  }

  function updateEnabled() {
    const preset = selectedPreset()?.value || 'custom';
    const isCustom = preset === 'custom';
    [mainInput, accentInput, actionInput].forEach((input) => {
      if (input) input.disabled = !isCustom;
    });
    const panel = $('[data-custom-colors]', themeForm);
    panel?.classList.toggle('is-inactive', !isCustom);
  }

  function usePresetColors(input) {
    if (!input || input.value === 'custom') return;
    if (mainInput) mainInput.value = input.dataset.main || mainInput.value;
    if (accentInput) accentInput.value = input.dataset.accent || accentInput.value;
    if (actionInput) actionInput.value = input.dataset.action || actionInput.value;
  }

  presetInputs.forEach((input) => {
    input.addEventListener('change', () => {
      usePresetColors(input);
      updateEnabled();
      applyPreview();
    });
  });

  [mainInput, accentInput, actionInput].forEach((input) => {
    input?.addEventListener('input', () => {
      const custom = presetInputs.find((item) => item.value === 'custom');
      if (custom && !custom.checked) {
        custom.checked = true;
        updateEnabled();
      }
      applyPreview();
    });
  });

  usePresetColors(selectedPreset());
  updateEnabled();
  applyPreview();
}

/* ---------- Photo lightbox ---------- */

const lightbox = $('#lightbox');
const lightboxImage = $('#lightbox-image');

$$('[data-lightbox]').forEach((link) => {
  link.addEventListener('click', (event) => {
    if (!lightbox || typeof lightbox.showModal !== 'function') return;
    event.preventDefault();
    const source = link.dataset.lightbox || link.getAttribute('href');
    if (lightboxImage) {
      lightboxImage.src = source;
      lightboxImage.alt = 'Record photo';
    }
    lightbox.showModal();
  });
});

function closeLightbox() {
  if (!lightbox) return;
  if (typeof lightbox.close === 'function') lightbox.close();
  if (lightboxImage) lightboxImage.src = '';
}

$('[data-lightbox-close]')?.addEventListener('click', closeLightbox);
lightbox?.addEventListener('click', (event) => {
  if (event.target === lightbox) closeLightbox();
});

/* ---------- Balance chart ---------- */

initBalanceCharts();
