/*
 * Reserve: a small reservation widget backed by a Google Sheet (see apps-script/Code.gs).
 * Works for counted items (2 loaves left) and for time slots (one 10:00 session).
 *
 * Usage:
 *   <div id="reserve"></div>
 *   <script src="reserve.js"></script>
 *   <script>
 *     Reserve.mount(document.getElementById('reserve'), {
 *       api: 'https://script.google.com/macros/s/XXXX/exec',
 *       onUnavailable: function () { ... show your fallback ... }
 *     });
 *   </script>
 */
(function () {
  'use strict';

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var money = function (v) { return '$' + (Math.round(v * 100) / 100).toFixed(2).replace(/\.00$/, ''); };
  var store = {
    get: function (k) { try { return localStorage.getItem('reserve.' + k) || ''; } catch (e) { return ''; } },
    set: function (k, v) { try { localStorage.setItem('reserve.' + k, v); } catch (e) {} }
  };

  function lineCost(o, q) {
    if (o.deal && o.deal.qty > 1) return Math.floor(q / o.deal.qty) * o.deal.price + (q % o.deal.qty) * o.price;
    return o.price * q;
  }

  function mount(root, opts) {
    var state = { data: null, cart: {}, busy: false, msg: '', done: null };
    root.classList.add('rsv');

    function unavailable() {
      root.innerHTML = '';
      root.hidden = true;
      if (opts.onUnavailable) opts.onUnavailable();
    }

    function load(keepMsg) {
      if (!opts.api) return unavailable();
      if (!state.data) root.innerHTML = '<p class="rsv-muted">Loading this week&rsquo;s bake&hellip;</p>';
      fetch(opts.api, { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.ok) throw new Error(d.error);
          state.data = d;
          // drop anything from the cart that is no longer available
          d.offerings.forEach(function (o) {
            if ((state.cart[o.id] || 0) > o.left) state.cart[o.id] = o.left;
          });
          if (!keepMsg) state.msg = '';
          if (opts.onLoad) opts.onLoad(d);
          render();
        })
        .catch(unavailable);
    }

    function total() {
      return state.data.offerings.reduce(function (s, o) { return s + lineCost(o, state.cart[o.id] || 0); }, 0);
    }

    function itemRow(o) {
      var q = state.cart[o.id] || 0, max = o.left;
      if (state.data.maxPerItem) max = Math.min(max, state.data.maxPerItem);
      var leftTxt = o.left === 0 ? 'Sold out' : o.slot ? 'Available' : o.left + ' left';
      var leftCls = o.left === 0 ? 'out' : o.left <= 2 && !o.slot ? 'low' : '';
      var meta = money(o.price) + (o.deal ? ' · ' + o.deal.qty + ' for ' + money(o.deal.price) : '') +
                 (o.slot && o.slot.minutes ? ' · ' + o.slot.minutes + ' min' : '');
      var title = o.slot ? o.slot.time + ' · ' + o.name : o.name;
      var control = o.slot
        ? '<button type="button" class="rsv-pick' + (q ? ' on' : '') + '" data-id="' + esc(o.id) + '" data-d="toggle"' +
            (o.left === 0 ? ' disabled' : '') + ' aria-pressed="' + (q ? 'true' : 'false') + '">' + (q ? 'Selected' : 'Select') + '</button>'
        : '<div class="rsv-step">' +
            '<button type="button" data-id="' + esc(o.id) + '" data-d="-1" aria-label="One fewer ' + esc(o.name) + '"' + (q === 0 ? ' disabled' : '') + '>&minus;</button>' +
            '<span aria-live="polite">' + q + '</span>' +
            '<button type="button" data-id="' + esc(o.id) + '" data-d="1" aria-label="One more ' + esc(o.name) + '"' + (q >= max ? ' disabled' : '') + '>+</button>' +
          '</div>';
      return '<li class="rsv-item' + (o.left === 0 ? ' sold' : '') + '">' +
        '<div class="rsv-info"><div class="rsv-name">' + esc(title) + '</div>' +
        (o.description ? '<div class="rsv-desc">' + esc(o.description) + '</div>' : '') +
        '<div class="rsv-meta">' + esc(meta) + ' · <span class="rsv-left ' + leftCls + '">' + leftTxt + '</span></div></div>' +
        control + '</li>';
    }

    function listHtml(offers) {
      var hasSlots = offers.some(function (o) { return o.slot; });
      if (!hasSlots) return '<ul class="rsv-list">' + offers.map(itemRow).join('') + '</ul>';
      var groups = [], byDay = {};
      offers.slice().sort(function (a, b) {
        return (a.slot ? a.slot.start : '9') < (b.slot ? b.slot.start : '9') ? -1 : 1;
      }).forEach(function (o) {
        var day = o.slot ? o.slot.day : 'Other';
        if (!byDay[day]) { byDay[day] = []; groups.push(day); }
        byDay[day].push(o);
      });
      return groups.map(function (g) {
        return '<h4 class="rsv-day">' + esc(g) + '</h4><ul class="rsv-list">' + byDay[g].map(itemRow).join('') + '</ul>';
      }).join('');
    }

    function render() {
      var d = state.data;
      if (state.done) return renderDone();

      var head = '<div class="rsv-when"><span>Pickup ' + esc(d.pickup.label) + '</span>' +
                 (d.deadlineLabel ? '<span class="rsv-muted">Order by ' + esc(d.deadlineLabel) + '</span>' : '') + '</div>';

      if (!d.open) {
        root.innerHTML = head + '<p class="rsv-closed">Orders are closed for this pickup. Check back soon for the next bake.</p>';
        return;
      }
      var anyLeft = d.offerings.some(function (o) { return o.left > 0; });
      if (!anyLeft) {
        root.innerHTML = head + '<p class="rsv-closed">Everything is reserved for this pickup. Thank you!</p>';
        return;
      }

      var t = total();
      var name = root.querySelector('#rsv-name'), phone = root.querySelector('#rsv-phone');
      var nameVal = name ? name.value : store.get('name'), phoneVal = phone ? phone.value : store.get('phone');

      root.innerHTML = head + listHtml(d.offerings) +
        '<form class="rsv-form" novalidate>' +
          '<label for="rsv-name">Name</label><input id="rsv-name" autocomplete="name" maxlength="60" value="' + esc(nameVal) + '">' +
          '<label for="rsv-phone">Phone</label><input id="rsv-phone" type="tel" autocomplete="tel" maxlength="30" value="' + esc(phoneVal) + '">' +
          '<input class="rsv-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
          '<div class="rsv-total"><span>Total</span><strong>' + money(t) + '</strong></div>' +
          (state.msg ? '<p class="rsv-msg" role="alert">' + esc(state.msg) + '</p>' : '') +
          '<button type="submit" class="rsv-go"' + (t <= 0 || state.busy ? ' disabled' : '') + '>' +
            (state.busy ? 'Reserving&hellip;' : 'Reserve') + '</button>' +
          '<p class="rsv-muted rsv-fine">Your items are held as soon as you reserve. Pay with Venmo on the next screen.</p>' +
        '</form>';
    }

    function renderDone() {
      var o = state.done.order;
      root.innerHTML =
        '<div class="rsv-done">' +
          '<p class="rsv-big">You&rsquo;re reserved, ' + esc(o.name.split(' ')[0]) + '.</p>' +
          '<p class="rsv-muted">Order #' + esc(o.number) + ' · Pickup ' + esc(o.pickup) + '</p>' +
          '<ul class="rsv-lines">' + o.lines.map(function (l) {
            return '<li><span>' + esc(l.qty) + ' &times; ' + esc(l.name) + '</span><span>' + money(l.cost) + '</span></li>';
          }).join('') + '<li class="rsv-sum"><span>Total</span><span>' + money(o.total) + '</span></li></ul>' +
          '<a class="rsv-venmo" href="' + esc(state.done.venmoUrl) + '" rel="noopener">Pay ' + money(o.total) + ' with Venmo</a>' +
          '<p class="rsv-muted rsv-fine">Opens Venmo with the amount and your order number filled in. ' +
            'Please take a screenshot of this page for your records.</p>' +
          '<button type="button" class="rsv-link" data-d="again">Place another order</button>' +
        '</div>';
    }

    function submit() {
      var d = state.data;
      var name = root.querySelector('#rsv-name').value.trim();
      var phone = root.querySelector('#rsv-phone').value.trim();
      var hp = root.querySelector('.rsv-hp').value;
      if (!name) { state.msg = 'Please add your name.'; return render(); }
      if (phone.replace(/\D/g, '').length < 10) { state.msg = 'Please add a phone number so I can reach you.'; return render(); }
      store.set('name', name); store.set('phone', phone);

      var items = {};
      d.offerings.forEach(function (o) { if (state.cart[o.id]) items[o.id] = state.cart[o.id]; });
      state.busy = true; state.msg = ''; render();

      // text/plain keeps this a "simple" request, which Apps Script accepts cross-origin
      fetch(opts.api, { method: 'POST', body: JSON.stringify({ name: name, phone: phone, items: items, website: hp }) })
        .then(function (r) { return r.json(); })
        .then(function (res) {
          state.busy = false;
          if (res.ok && res.order) {
            state.done = res; state.cart = {};
            render();
            root.scrollIntoView({ block: 'start', behavior: 'smooth' });
          } else {
            state.msg = res.error || 'Something went wrong. Please try again.';
            if (res.refresh) load(true); else render();
          }
        })
        .catch(function () {
          state.busy = false;
          state.msg = 'Could not reach the order system. Please try again, or text me your order.';
          render();
        });
    }

    root.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.d === 'again') { state.done = null; return load(); }
      var id = b.dataset.id;
      if (!id) return;
      var o = state.data.offerings.filter(function (x) { return x.id === id; })[0];
      var q = state.cart[id] || 0;
      if (b.dataset.d === 'toggle') q = q ? 0 : 1;
      else q = Math.max(0, Math.min(o.left, q + Number(b.dataset.d)));
      state.cart[id] = q; state.msg = '';
      render();
    });
    root.addEventListener('input', function () {
      var m = root.querySelector('.rsv-msg');
      if (m) { m.remove(); state.msg = ''; }
    });
    root.addEventListener('submit',function (e) { e.preventDefault(); if (!state.busy) submit(); });

    load();
    return { reload: load };
  }

  window.Reserve = { mount: mount };
})();
