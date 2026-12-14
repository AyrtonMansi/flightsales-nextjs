'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const wizard = byId('wizard');
  const form = byId('list-form');
  const fields = form.elements;
  const pages = [...form.querySelectorAll('.list-step')];
  const next = byId('list-next');
  const picker = byId('list-files');
  const choose = byId('choose-photos');
  const photos = [];
  const maxYear = new Date().getFullYear() + 1;
  let step = 0, draftId, revisionOf, session = 0, processing = false, sending = false;

  // Keep the standalone page independent of the marketplace build. Values match src/lib/constants.js.
  function choices(control, values) {
    for (const value of values) control.append(new Option(value, value));
  }
  choices(byId('list-makes'), ["Airbus", "American Champion", "Aquila", "AutoGyro", "Aviat", "Beechcraft", "Bell", "BRM Aero", "Cessna", "Cirrus", "CubCrafters", "DAHER", "Diamond", "Dynali", "Flight Design", "Grumman", "GippsAero", "Guimbal", "HondaJet", "Icon", "Jabiru", "Lancair", "Lockheed", "Magni", "Maule", "Mooney", "Pipistrel", "Piper", "Pilatus", "Quest", "Robinson", "Rockwell", "Rotorway", "Schweizer", "Sling", "Socata", "Stemme", "Tecnam", "Vans", "Vulcanair", "XtremeAir"]);
  choices(fields.category, ["Single Engine Piston", "Multi Engine Piston", "Turboprop", "Light Jet", "Midsize Jet", "Heavy Jet", "Helicopter", "Gyrocopter", "Ultralight", "LSA", "Warbird", "Glider", "Amphibious/Seaplane", "Drone & eVTOL"]);
  choices(fields.condition, ["New", "Pre-Owned", "Project/Restoration"]);
  choices(fields.state, ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "NT", "ACT"]);
  fields.year.max = maxYear;

  function fieldError(input, message) {
    const id = 'error-' + input.name;
    if (!byId(id)) {
      const note = document.createElement('span');
      note.id = id;
      note.className = 'field-error';
      input.closest('label').append(note);
      input.setAttribute('aria-describedby', [input.getAttribute('aria-describedby'), id].filter(Boolean).join(' '));
    }
    byId(id).textContent = message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function updateCount() {
    const count = fields.description.value.length.toLocaleString('en-AU');
    byId('description-count').textContent = '20 characters minimum · ' + count + ' / 4,000';
  }

  function changed() {
    draftId = null;
    fields.authority.checked = false;
    byId('submit-error').textContent = '';
  }
  form.addEventListener('input', ({target}) => {
    if (target.hasAttribute('aria-invalid')) fieldError(target, '');
    if (target === fields.description) updateCount();
    if (target === fields.rego) {
      byId('rego-note').textContent = '';
      resetSuggestions();
    }
    if (pages.slice(0,4).some(page => page.contains(target))) changed();
  });

  const identityFields = ['manufacturer','model','year','category'];
  const suggestions = new Map();
  let lookup;
  function resetSuggestions() {
    for (const [key,value] of suggestions) {
      if (fields[key].value === value) fields[key].value = '';
    }
    suggestions.clear();
    byId('match-note').textContent = 'Check the make, model and year against your records.';
  }
  function registration() {
    const raw = fields.rego.value.trim().toUpperCase();
    const match = /^(?:VH[ -]?)?([A-Z0-9]{3})$/.exec(raw);
    return match ? 'VH-' + match[1] : raw;
  }
  function manual() {
    lookup?.abort();
    fields.rego.value = registration();
    if (readDetails()) showStep(1);
  }
  byId('manual').onclick = manual;
  async function lookupRegistration() {
    const rego = registration();
    const note = byId('rego-note');
    if (!/^VH-[A-Z0-9]{3}$/.test(rego)) {
      note.textContent = 'Enter an Australian registration like VH-ABC, or choose Enter manually to continue.';
      fields.rego.focus();
      return;
    }
    fields.rego.value = rego;
    const controller = new AbortController();
    lookup = controller;
    const timer = setTimeout(() => controller.abort('timeout'), 6000);
    next.disabled = fields.rego.disabled = true;
    next.textContent = 'Looking up…';
    note.textContent = '';
    try {
      // Only an initial is sent. The exact match runs locally in this browser.
      const result = await fetch('/registry/'+rego[3]+'.json', {signal:controller.signal,credentials:'omit'});
      if (!result.ok) throw new Error();
      const {aircraft,date} = await result.json();
      if (lookup !== controller || step !== 0 || controller.signal.aborted) return;
      const age = (Date.now()-Date.parse(date+'T00:00:00Z'))/86400000;
      if (!Number.isFinite(age) || age > 31 || age < -1) throw new Error();
      const record = aircraft[rego.slice(3)];
      if (!record) {
        note.textContent = 'No match in this register. Check the rego or enter the details manually.';
        return;
      }
      const [manufacturer,model,year,category] = record;
      const values = {manufacturer,model,year,category};
      const conflicts = identityFields.some(k=>values[k] && fields[k].value && String(values[k])!==fields[k].value);
      if (conflicts && !confirm('Replace existing aircraft details with the CASA suggestions?')) return;
      for (const key of identityFields) {
        const value = values[key];
        if (!value) continue;
        fields[key].value = String(value);
        suggestions.set(key,fields[key].value);
        if (fields[key].hasAttribute('aria-invalid')) fieldError(fields[key],'');
      }
      changed();
      byId('match-note').textContent = rego+' · CASA register dated '+new Date(date+'T00:00:00Z').toLocaleDateString('en-AU',{day:'numeric',month:'short',year:'numeric'})+'. Check the suggestions and complete any missing fields.';
      showStep(1);
    } catch {
      if (step === 0 && lookup === controller) note.textContent = 'We can’t check the register right now. Enter manually or try again.';
    } finally {
      clearTimeout(timer);
      if (lookup === controller) {
        lookup = null;
        next.disabled = fields.rego.disabled = false;
        if (step === 0) next.textContent = 'Look up rego';
      }
    }
  }

  function readDetails() {
    const value = key => fields[key].value.trim();
    const price = value('price').replace(/^\$\s*/, '');
    const year = value('year');
    const errors = {};
    for (const [key, name] of Object.entries({manufacturer:'manufacturer', model:'model', city:'city or town'})) {
      if (!value(key) || value(key).length > 80) errors[key] = 'Enter the ' + name + ' in 80 characters or fewer.';
    }
    if (!value('category')) errors.category = 'Select the aircraft type.';
    if (!value('condition')) errors.condition = 'Select the aircraft’s condition.';
    if (!value('state')) errors.state = 'Select the state or territory where the aircraft is based.';
    if (!/^\d{4}$/.test(year) || +year < 1903 || +year > maxYear) errors.year = 'Enter a year from 1903 to ' + maxYear + '.';
    if (!/^[a-z0-9-]{0,16}$/i.test(value('rego'))) errors.rego = 'Use up to 16 letters, digits or hyphens.';
    const amount = Number(price.replaceAll(',', ''));
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(price) || amount < 1 || amount > 2000000000) {
      errors.price = 'Enter a whole dollar amount from $1 to $2,000,000,000.';
    }
    for (const key of ['ttaf','eng_hours']) {
      const hours = value(key);
      if (key === 'eng_hours' && !hours && !fields[key].validity.badInput) continue;
      if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(hours) || +hours > 999999.99) {
        errors[key] = 'Enter 0 to 999999.99 hours with up to two decimal places.';
      }
    }
    if (value('description').length < 20 || value('description').length > 4000) {
      errors.description = 'Write a description of 20 to 4,000 characters.';
    }
    const invalid = Object.keys(errors).filter(key=>step >= 4 || pages[step].contains(fields[key]));
    if (invalid.length) {
      const page = pages.findIndex(p=>p.contains(fields[invalid[0]]));
      if (page !== step) showStep(page);
      for (const key of invalid) fieldError(fields[key], errors[key]);
      fields[invalid[0]].focus();
      return null;
    }
    return {
      manufacturer: value('manufacturer'), model: value('model'), year: Number(year),
      category: value('category'), condition: value('condition'), price: amount,
      state: value('state'), city: value('city'), ttaf: Number(value('ttaf')),
      eng_hours: value('eng_hours') ? Number(value('eng_hours')) : null,
      rego: value('rego').toUpperCase(), description: value('description'), authority: fields.authority.checked
    };
  }

  // Rasterising locally removes metadata, including GPS coordinates, before upload.
  async function prepare(file) {
    if (!/^image\/(jpeg|webp|png|heic|heif)$/i.test(file.type)) throw new Error();
    const image = new Image();
    image.src = URL.createObjectURL(file);
    const canvas = document.createElement('canvas');
    try {
      await image.decode();
      const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.89, 0.78, 0.65, 0.5]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (blob && blob.size > 0 && blob.size <= 1900000) {
          const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
          return {blob, hash: new Uint8Array(digest).join('-')};
        }
      }
      throw new Error();
    } finally {
      canvas.width = canvas.height = 0;
      URL.revokeObjectURL(image.src);
    }
  }

  function photoControl(text, i, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-label', text + ' · photo ' + (i + 1));
    button.onclick = () => {
      if (processing || sending) return;
      const [photo] = photos.splice(i, 1);
      if (action === 'cover') photos.unshift(photo);
      else URL.revokeObjectURL(photo.url);
      changed();
      byId('photo-error').textContent = '';
      renderPhotos(false);
      if (choose.disabled) byId('chosen-photos').querySelector('button').focus();
      else choose.focus();
    };
    return button;
  }

  function renderPhotos(review) {
    const list = byId(review ? 'review-photos' : 'chosen-photos');
    list.replaceChildren();
    photos.forEach((photo, i) => {
      const tile = document.createElement('li');
      const image = new Image();
      image.src = photo.url;
      image.alt = i === 0 ? 'Listing cover photo' : 'Aircraft photo ' + (i + 1);
      tile.append(image);
      if (!review) {
        if (i) tile.append(photoControl('Make cover', i, 'cover'));
        tile.append(photoControl('Remove', i, 'remove'));
      }
      list.append(tile);
    });
    if (review) return;
    choose.disabled = photos.length === 8;
    byId('photo-progress').textContent = photos.length
      ? photos.length + ' of 8 ready. The first photo will be your cover.'
      : 'Photos stay on this device until you submit.';
  }

  async function addPhotos(files) {
    if (!files.length || processing || sending || step !== 4) return;
    const current = session;
    processing = true;
    byId('list-fields').disabled = true;
    const warnings = new Set();
    byId('photo-error').textContent = '';
    for (const [i, file] of files.entries()) {
      if (photos.length >= 8) {
        warnings.add('There’s room for eight photos. Remove one to choose another.');
        break;
      }
      byId('photo-progress').textContent = 'Preparing photo ' + (i + 1) + ' of ' + files.length + '…';
      try {
        const photo = await prepare(file);
        if (current !== session) return;
        if (photos.some(other => photo.hash === other.hash)) {
          warnings.add('We skipped duplicate photos.');
          continue;
        }
        photo.url = URL.createObjectURL(photo.blob);
        photos.push(photo);
        changed();
      } catch {
        if (current !== session) return;
        warnings.add('We couldn’t prepare one or more files. Try a smaller JPEG, PNG or WebP image.');
      }
    }
    processing = false;
    byId('list-fields').disabled = false;
    renderPhotos(false);
    byId('photo-error').textContent = [...warnings].join(' ');
  }
  choose.onclick = () => picker.click();
  picker.onchange = () => {
    const files = [...picker.files];
    picker.value = '';
    addPhotos(files);
  };
  choose.ondragover = e => { e.preventDefault(); choose.classList.add('over'); };
  choose.ondragleave = () => choose.classList.remove('over');
  choose.ondrop = e => {
    e.preventDefault();
    choose.classList.remove('over');
    addPhotos([...e.dataTransfer.files]);
  };

  function review(d) {
    byId('review-name').textContent = [d.year, d.manufacturer, d.model].join(' ');
    const rows = byId('review-details');
    rows.replaceChildren();
    const specs = {
      'Asking price': '$' + d.price.toLocaleString('en-AU') + ' AUD',
      'Location': d.city + ', ' + d.state, 'Registration': d.rego || 'Omitted',
      'Aircraft type': d.category, 'Condition': d.condition, 'Airframe hours': d.ttaf.toLocaleString('en-AU'),
      'Engine hours': d.eng_hours === null ? 'Omitted' : d.eng_hours.toLocaleString('en-AU')
    };
    for (const [title, text] of Object.entries(specs)) {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      const value = document.createElement('dd');
      term.textContent = title;
      value.textContent = text;
      row.append(term, value);
      rows.append(row);
    }
    byId('review-description').textContent = d.description;
    renderPhotos(true);
  }

  function showStep(index) {
    step = index;
    pages.forEach((page, i) => {
      page.hidden = i !== step;
      const marker = byId('list-steps').children[i];
      if (i === step) marker.setAttribute('aria-current', 'step');
      else marker.removeAttribute('aria-current');
    });
    byId('list-back').hidden = step === 0;
    byId('manual').hidden = step !== 0;
    byId('casa-credit').hidden = step > 1;
    const finalAction = revisionOf ? 'Submit changes for review' : window.launchSeller?.canLogin ? 'Save and sign in' : window.launchSeller?.preparing ? 'Save draft on this device' : 'Secure free listing';
    next.textContent = ['Look up rego','Continue to hours','Continue to sale','Continue to photos','Review listing',finalAction][step];
    byId('draft-save').hidden = step === 5 && window.launchSeller?.preparing;
    fields.authority.closest('label').hidden = !!window.launchSeller?.preparing;
    if (!wizard.hidden) {
      pages[step].querySelector('h2').focus({preventScroll:true});
      wizard.scrollIntoView({block:'start', behavior:'instant'});
    }
  }
  byId('list-back').onclick = () => showStep(step - 1);
  form.querySelectorAll('[data-edit]').forEach(button => {
    button.onclick = () => showStep(Number(button.dataset.edit));
  });

  // Drafts are opt-in and local to this browser. Never store session tokens or consent.
  const draftNote = byId('draft-message');
  const draftRows = [...form.querySelectorAll('.draft-resume')];
  const ownerKey = () => window.launchSeller?.sellerId || 'guest';
  let savedKey, savedVersion, available = [], writing = false, draftRead = 0;

  function storeDraft(action, key, value, version, guestVersion) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('flight-sales-drafts', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('aircraft');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('aircraft', action === 'read' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('aircraft');
        const read = store.get(key);
        read.onsuccess = () => {
          if (action === 'read') return;
          if ((read.result?.version ?? null) !== (version ?? null)) return tx.abort();
          if (action === 'delete') return store.delete(key);
          if (!guestVersion) return store.put(value, key);
          // Claim only the guest copy we resumed. Both version checks and
          // both writes share a transaction, so a conflict or failed save
          // leaves each browser slot intact.
          const guest = store.get('guest');
          guest.onsuccess = () => {
            if (guest.result?.version !== guestVersion) return tx.abort();
            store.put(value, key);
            store.delete('guest');
          };
        };
        tx.oncomplete = () => resolve(read.result);
        tx.onabort = () => reject(tx.error);
        db.close();
      };
    });
  }
  async function refreshDrafts() {
    const read = ++draftRead, key = ownerKey();
    for (const row of draftRows) row.hidden = true;
    available = [];
    try {
      // A seller may have started another aircraft before opening their sign-in link.
      const keys = key === 'guest' ? [key] : [key, 'guest'];
      const drafts = await Promise.all(keys.map(k => storeDraft('read', k)));
      if (read !== draftRead || key !== ownerKey()) return;
      available = drafts.filter(Boolean).sort((a,b) => b.time - a.time);
      available.forEach((draft,index) => {
        const row = draftRows[index];
        const [restore,remove] = row.querySelectorAll('button');
        const guest = draft.key === 'guest';
        const label = available.length === 2 ? (guest ? 'signed-out draft' : 'signed-in draft') :
          (guest ? 'device draft' : 'draft');
        const date = document.createElement('time');
        date.dateTime = new Date(draft.time).toISOString();
        date.textContent = new Date(draft.time).toLocaleDateString('en-AU',{day:'numeric',month:'short'});
        restore.replaceChildren('Resume ' + label, date);
        remove.textContent = available.length === 2 ? 'Delete' : 'Delete saved copy';
        remove.setAttribute('aria-label', available.length === 2 ? 'Delete ' + label : 'Delete saved copy');
        row.hidden = false;
      });
    } catch {
      if (read === draftRead) draftNote.textContent = 'This browser cannot access saved drafts. Keep this tab open.';
    }
  }
  window.addEventListener('launch:ready', refreshDrafts);
  if (!wizard.hidden) refreshDrafts();
  const controls = pages.slice(0,4).flatMap(page=>[...page.querySelectorAll('[name]')]);
  function loadForm(values,images,sourceId,index) {
    revisionOf = sourceId;
    byId('revision').hidden = !revisionOf;
    for (const c of controls) c.value = values[c.name] ?? '';
    for (const p of images) photos.push({...p, url:URL.createObjectURL(p.blob)});
    updateCount();
    renderPhotos(false);
    showStep(index);
    if (step === 5) { const details = readDetails(); if (details) review(details); }
  }
  const hasWork = () => photos.length || controls.some(c => c.value);
  window.addEventListener('launch:edit', ({detail:{row,photos:images}}) => {
    if (window.launchSeller?.managementOnly && window.launchSeller?.sellerId) wizard.hidden=false;
    if (wizard.hidden || writing || sending || processing) {
      draftNote.textContent = 'Wait for the current task to finish, then open the listing again.';
      return;
    }
    if (hasWork() && !confirm('Replace the open form with your submitted listing? Any unsaved changes will be lost.')) return;
    clearDraft();
    byId('list-success').hidden = true;
    form.hidden = false;
    loadForm(row.details,images,row.id,5);
  });
  window.addEventListener('launch:closed', ({detail:id}) => {
    if (revisionOf === id || byId('reservation-id').textContent === id) restart();
  });
  byId('cancel-edit').onclick = () => {
    if (processing || writing || sending || !confirm('Discard unsaved changes and return to a blank form? Your submitted listing will stay as it is.')) return;
    restart();
  };
  draftRows.forEach((row,index) => {
    const [restore,remove] = row.querySelectorAll('button');
    restore.onclick = () => restoreDraft(available[index]);
    remove.onclick = () => deleteDraft(available[index]);
  });
  function restoreDraft(draft) {
    if (!draft || writing || sending || processing) return;
    if (hasWork() && !confirm('Replace your current work with the saved draft?')) return;
    clearDraft();
    savedKey = draft.key;
    savedVersion = draft.version;
    draftId = draft.id;
    for (const [name,value] of (draft.suggestions || [])) if (identityFields.includes(name)) suggestions.set(name,value);
    loadForm(draft.values,draft.photos,draft.revisionOf,Math.min(5, draft.step || 0));
    draftNote.textContent = 'Draft restored. Check your details and photos before submitting.';
  }
  async function deleteDraft(draft) {
    if (!draft || writing || processing || sending) return;
    const label = draft.key === 'guest' ? 'signed-out' : 'signed-in';
    if (!confirm('Delete the ' + label + ' draft from this browser? The open form will stay as it is.')) return;
    const current = session;
    writing = true;
    try {
      await storeDraft('delete', draft.key, undefined, draft.version);
      if (current !== session) return;
      if (savedKey === draft.key) savedKey = savedVersion = null;
      draftNote.textContent = 'Saved copy deleted from this browser.';
    } catch {
      if (current === session) draftNote.textContent = 'The saved copy may have changed in another tab. Check before retrying.';
    } finally {
      writing = false;
      await refreshDrafts();
    }
  }
  async function saveDraft() {
    if (writing || sending || processing) return;
    const key = ownerKey();
    if (savedKey && savedKey !== 'guest' && savedKey !== key) {
      draftNote.textContent = 'Sign in to the same account before saving this draft.';
      return;
    }
    const movingGuest = savedKey === 'guest' && key !== 'guest';
    const existing = available.find(draft => draft.key === key);
    if (existing && savedKey !== key && !confirm(movingGuest
      ? 'Move this draft to your signed-in drafts on this device? This replaces your other signed-in draft and removes this signed-out copy.'
      : 'Replace the previous saved draft on this device?')) return;
    const current = session;
    writing = true;
    try {
      const draft = {
        key, time:Date.now(), version:crypto.randomUUID(), id:draftId ??= crypto.randomUUID(),
        step, revisionOf, suggestions:[...suggestions],
        values:Object.fromEntries(controls.map(c => [c.name, c.value])),
        photos:photos.map(({blob,hash}) => ({blob,hash}))
      };
      await storeDraft('save', key, draft, savedKey === key ? savedVersion : existing?.version,
        movingGuest ? savedVersion : undefined);
      if (current !== session) return;
      savedKey = key;
      savedVersion = draft.version;
      draftNote.textContent = revisionOf ? 'Draft saved in this browser. Your changes have not been submitted.' :
        'Draft saved in this browser. Your listing has not been submitted or reserved.';
      return true;
    } catch {
      draftNote.textContent = 'Couldn’t save your draft. Check storage space and any other open tabs. Your work is still in this tab.';
    } finally {
      writing = false;
      await refreshDrafts();
    }
  }
  byId('draft-save').onclick = saveDraft;

  function clearDraft() {
    session++;
    lookup?.abort();
    lookup = null;
    fields.rego.disabled = next.disabled = false;
    resetSuggestions();
    byId('rego-note').textContent='';
    savedKey = savedVersion = null;
    byId('draft-message').textContent = '';
    refreshDrafts();
    processing = sending = false;
    draftId = null;
    revisionOf = undefined;
    byId('revision').hidden = true;
    form.reset();
    updateCount();
    byId('list-fields').disabled = false;
    for (const photo of photos.splice(0)) URL.revokeObjectURL(photo.url);
    renderPhotos(false);
    for (const input of form.querySelectorAll('[aria-invalid]')) fieldError(input, '');
    for (const id of ['photo-error','review-name','review-details','review-description','review-photos','submit-progress','submit-error','reservation-id']) {
      byId(id).replaceChildren();
    }
  }

  function restart() {
    if (window.launchSeller?.managementOnly) wizard.hidden=true;
    clearDraft();
    byId('list-success').hidden = true;
    form.hidden = false;
    showStep(0);
  }
  window.addEventListener('launch:logout', () => { wizard.hidden = true; restart(); });
  byId('list-another').onclick = restart;

  async function reserve(details) {
    const current = session;
    const progress = byId('submit-progress');
    const error = byId('submit-error');
    sending = true;
    byId('list-fields').disabled = true;
    next.textContent = 'Submitting…';
    error.textContent = '';
    progress.textContent = 'Securing your listing…';
    try {
      if (!window.launchSeller?.submit || !window.crypto?.randomUUID) {
        throw new Error('We can’t connect to listing services. Check your connection and try again.');
      }
      draftId ??= crypto.randomUUID();
      const result = await window.launchSeller.submit(
        {id: draftId, revisionOf, details, photos: photos.map(photo => photo.blob)},
        message => { if (session === current) progress.textContent = message; }
      );
      if (session !== current) return;
      if (!result?.id || result.status !== 'reserved') throw new Error('We couldn’t confirm your listing. Please retry here.');
      if (savedKey) {
        try { await storeDraft('delete', savedKey, undefined, savedVersion); } catch { /* An independent saved copy was edited or storage is unavailable. */ }
      }
      byId('list-success').querySelector('h2').textContent = revisionOf ? 'Changes submitted for review' : 'Free listing secured';
      clearDraft();
      form.hidden = true;
      byId('reservation-id').textContent = result.id;
      byId('list-success').hidden = false;
      byId('list-success').querySelector('h2').focus();
      window.dispatchEvent(new Event('launch:reserved'));
    } catch (cause) {
      if (session !== current) return;
      sending = false;
      progress.textContent = '';
      error.textContent = (cause?.message || 'We couldn’t confirm your listing.') + ' Your details and photos are still in this tab.';
      byId('list-fields').disabled = false;
      next.textContent = 'Retry submission';
      error.focus();
    }
  }
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (wizard.hidden || form.hidden || sending || processing || writing) return;
    if (step === 0) return lookupRegistration();
    const details = readDetails();
    if (!details) return;
    if (step < 4) return showStep(step+1);
    if (!photos.length) {
      byId('photo-error').textContent = 'Add at least one photo before reviewing your listing.';
      choose.focus();
      return;
    }
    if (step === 4) {
      review(details);
      return showStep(5);
    }
    if (window.launchSeller?.preparing) return saveDraft().then(saved=>{
      if (saved && window.launchSeller.canLogin) window.launchSeller.signIn();
    });
    if (!details.authority) {
      fieldError(fields.authority, 'Confirm you have permission to list this aircraft and its photos.');
      fields.authority.focus();
      return;
    }
    reserve(details);
  });
})();
