const samples = [
  { name: "Metro-side covered bay", area: "Indiranagar", vehicle: "Car", price: 50, amenities: ["covered","security"] },
  { name: "Market side parking", area: "Koramangala", vehicle: "Two-wheeler", price: 20, amenities: [] },
  { name: "Office district bay", area: "Whitefield", vehicle: "Car", price: 70, amenities: ["ev","accessible"] },
];

const storageKey = "parkin.listings.v1";
const hourMs = 3600000;
const istOffsetMs = 330 * 60000;
const dateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short",
});
const reservationKey = "parkin.reservations.v1";
const reservation = document.querySelector("#reservation");
const reservationCards = document.querySelector("#reservations");
const reservationFeedback = document.querySelector("#reservation-feedback");
const quote = document.querySelector("#quote");
const slotStatus = document.querySelector("#slot-status");
const confirmBooking = reservation.querySelector("button");
let savingReservation = false;
let selectedSpot = null;
const filters = document.querySelector("#filters");
const listing = document.querySelector("#listing");
const results = document.querySelector("#results");
const count = document.querySelector("#count");
const feedback = document.querySelector("#feedback");
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

function isValidSpot(spot) {
  return Boolean(spot && typeof spot.name === "string" && spot.name.trim()
    && typeof spot.area === "string" && spot.area.trim()
    && ["Car", "Two-wheeler"].includes(spot.vehicle)
    && Number.isInteger(spot.price) && spot.price >= 0 && spot.price <= 10000);
}

function loadEntries(key, isValid) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(saved) ? saved.filter(isValid) : [];
  } catch {
    return [];
  }
}

function loadListings() {
  return loadEntries(storageKey, isValidSpot);
}

function loadReservations() {
  return loadEntries(reservationKey, entry =>
    entry && isValidSpot(entry.spot) && [1, 2, 3, 4].includes(entry.hours)
  );
}

function istInput(timestamp) {
  return new Date(timestamp + istOffsetMs).toISOString().slice(0, 16);
}

function parseArrival(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  const timestamp = Date.parse(value + ":00+05:30");
  return Number.isFinite(timestamp) && istInput(timestamp) === value ? timestamp : NaN;
}

function spotKey(spot) {
  return spot.id || JSON.stringify([spot.name, spot.area, spot.vehicle, spot.price]);
}

function hasOverlap(entries, spot, start, hours) {
  return entries.some(entry => spotKey(entry.spot) === spotKey(spot)
    && start < entry.start + entry.hours * hourMs
    && entry.start < start + hours * hourMs
    && entry.status !== "cancelled");
}

function updateSavedReservations(update) {
  if (navigator.locks) return navigator.locks.request(reservationKey, update);
  return Promise.resolve().then(update);
}

function reservationHours() {
  return Number(new FormData(reservation).get("hours"));
}

function bookingIssue(spot, start, hours) {
  if (!Number.isFinite(start) || start <= Date.now()) return "Choose a future arrival time in Bengaluru.";
  if (![1, 2, 3, 4].includes(hours)) return "Choose a parking duration of one to four hours.";
  if (hasOverlap(loadReservations(), spot, start, hours)) return "This time overlaps a saved reservation for this spot.";
  return null;
}

function updateQuote() {
  if (!selectedSpot) return;
  const hours = reservationHours();
  const start = parseArrival(reservation.elements.namedItem("arrival").value);
  const issue = bookingIssue(selectedSpot, start, hours);
  quote.textContent = "Estimated total: " + money.format(selectedSpot.price * hours);
  slotStatus.textContent = issue || "Available in this demo until " + dateTime.format(start + hours * hourMs) + " IST.";
  confirmBooking.disabled = savingReservation || Boolean(issue);
}

function selectSpot(spot, slot) {
  selectedSpot = spot;
  reservation.reset();
  const title = document.querySelector("#selected-spot");
  title.textContent = spot.name + " · " + spot.area;
  reservationFeedback.textContent = "";
  reservation.hidden = false;
  const arrival = reservation.elements.namedItem("arrival");
  const interval = 15 * 60000;
  arrival.min = istInput(Math.ceil((Date.now() + 1) / 60000) * 60000);
  arrival.value = slot ? istInput(slot.start) : istInput(Math.ceil((Date.now() + 1) / interval) * interval);
  if (slot) reservation.elements.namedItem("hours").value = String(slot.hours);
  updateQuote();
  document.querySelector("#reserve").scrollIntoView({ block: "start" });
  arrival.focus({ preventScroll: true });
}

function renderReservations() {
  const entries = loadReservations().map(({ spot, hours, start, id, status }) => {
    const card = document.createElement("article");
    const title = document.createElement("h3");
    const detail = document.createElement("p");
    title.textContent = spot.name;
    detail.textContent = spot.area + " · " + hours + (hours === 1 ? " hour" : " hours")
      + " · " + money.format(spot.price * hours);
    const timing = document.createElement("p");
    timing.textContent = Number.isFinite(start)
      ? dateTime.format(start) + " to " + dateTime.format(start + hours * hourMs) + " IST"
      : "Saved before scheduling was available";
    const state = document.createElement("p");
    state.textContent = status === "cancelled" ? "Cancelled" : Number.isFinite(start) && start + hours * hourMs <= Date.now() ? "Completed" : "Reserved (demo)";
    card.append(title, detail, timing, state);
    if (id && status !== "cancelled" && start >= Date.now()) {
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel reservation";
      cancel.setAttribute("aria-label", "Cancel reservation for " + spot.name + " at " + dateTime.format(start));
      cancel.addEventListener("click", () => cancelReservation(id));
      card.append(cancel);
    }
    return card;
  });
  reservationCards.replaceChildren(...entries);
}

async function cancelReservation(id) {
  try {
    await updateSavedReservations(() => {
      const entries = loadReservations();
      const target = entries.find(entry => entry.id === id);
      if (!target || target.status === "cancelled" || !Number.isFinite(target.start) || target.start < Date.now()) return;
      localStorage.setItem(reservationKey, JSON.stringify(entries.map(entry =>
        entry.id === id ? { ...entry, status: "cancelled", cancelledAt: Date.now() } : entry
      )));
    });
    renderReservations();
    if (filters.elements.namedItem("arrival").value) render();
    updateQuote();
    announceReservation("Demo reservation cancelled.");
  } catch {
    announceReservation("Your browser could not cancel this reservation.");
  }
}

function announceReservation(message) {
  reservationFeedback.textContent = message;
  reservationFeedback.tabIndex = -1;
  reservationFeedback.focus();
}

const favoritesKey = "parkin.favorites.v1";
const amenityNames = {covered:"Covered",ev:"EV charging",accessible:"Accessible",security:"Security"};
function amenitiesFor(spot) {
 return Array.isArray(spot.amenities) ? spot.amenities.filter(a=>Object.hasOwn(amenityNames,a)) : [];
}
function favorites() { return new Set(loadEntries(favoritesKey,x=>typeof x==="string")); }
function toggleFavorite(spot) {
 const saved=favorites(), key=spotKey(spot);
 if(saved.has(key)) saved.delete(key); else saved.add(key);
 try { localStorage.setItem(favoritesKey,JSON.stringify([...saved])); render(); 
 const target=[...results.querySelectorAll('button[data-favorite]')].find(b=>b.dataset.favorite===key);
 (target || filters.elements.namedItem("favorites")).focus();
 } catch { count.textContent="Could not save favorite."; }
}
function makeCard(spot, source, slot) {
  const card = document.createElement("article");
  const title = document.createElement("h3");
  const detail = document.createElement("p");
  const rate = document.createElement("strong");
  const label = document.createElement("p");
  title.textContent = spot.name;
  detail.textContent = spot.area + " · " + spot.vehicle;
  rate.textContent = money.format(spot.price) + " / hour";
  label.textContent = source;
  const reserve = document.createElement("button");
  reserve.type = "button";
  reserve.textContent = "Reserve (demo)";
  reserve.setAttribute("aria-label", "Reserve " + spot.name + " (demo)");
  reserve.addEventListener("click", () => selectSpot(spot, slot));
  const amenities=document.createElement("p");
  amenities.textContent=amenitiesFor(spot).map(a=>amenityNames[a]).join(" · ") || "Amenities not specified";
  const favorite=document.createElement("button");
  favorite.type="button"; favorite.dataset.favorite=spotKey(spot);
  favorite.textContent="Favorite";
  favorite.setAttribute("aria-label","Favorite "+spot.name);
  favorite.setAttribute("aria-pressed",String(favorites().has(spotKey(spot))));
  favorite.addEventListener("click",()=>toggleFavorite(spot));
  card.append(title, detail, rate, label, amenities, reserve, favorite);
  return card;
}

function render() {
  const values = new FormData(filters);
  const query = values.get("query").trim().toLowerCase();
  const vehicle = values.get("vehicle");
  const max = values.get("max");
  const arrivalInput = filters.elements.namedItem("arrival");
  const arrival = values.get("arrival");
  const start = parseArrival(arrival);
  const hours = Number(values.get("hours"));
  if (arrivalInput.validity.badInput || (arrival && (!Number.isFinite(start) || start <= Date.now()))) {
    results.replaceChildren();
    renderDiscoveryMap([],()=>{});
    count.textContent = "Choose a future arrival in Bengaluru, or clear the arrival to browse all spots.";
    return;
  }
  const slot = arrival ? { start, hours } : null;
  const bookings = slot ? loadReservations() : [];
  const entries = [
    ...loadListings().map(spot => ({ spot, source: "Saved on this device" })),
    ...samples.map(spot => ({ spot, source: "Sample listing" })),
  ];
  const saved=favorites();
  const matches = entries.filter(({ spot }) =>
    (spot.name + " " + spot.area).toLowerCase().includes(query)
    && (!vehicle || spot.vehicle === vehicle)
    && (!values.get("amenity") || amenitiesFor(spot).includes(values.get("amenity")))
    && (!values.has("favorites") || saved.has(spotKey(spot)))
    && (max === "" || spot.price <= Number(max))
    && (!slot || !hasOverlap(bookings, spot, slot.start, slot.hours))
  );
  const sort=values.get("sort");
  if(sort==="price-asc") matches.sort((a,b)=>a.spot.price-b.spot.price);
  if(sort==="price-desc") matches.sort((a,b)=>b.spot.price-a.spot.price);
  if(sort==="name") matches.sort((a,b)=>a.spot.name.localeCompare(b.spot.name));
  renderDiscoveryMap(matches, spot=>selectSpot(spot,slot));
  results.replaceChildren(...matches.map(({ spot, source }) => makeCard(spot, source, slot)));
  count.textContent = matches.length
    ? matches.length + (matches.length === 1 ? " spot" : " spots") + (slot ? " available" : " found")
    : slot ? "No spots match your filters for this time." : "No spots match your filters."
}

filters.addEventListener("input", render);
filters.addEventListener("submit", event => event.preventDefault());
listing.addEventListener("submit", event => {
  event.preventDefault();
  const values = new FormData(listing);
  const spot = {
    id: crypto.randomUUID(),
    name: values.get("name").trim(),
    area: values.get("area").trim(),
    vehicle: values.get("vehicle"),
    price: Number(values.get("price")),
    amenities: values.getAll("amenities").filter(a=>Object.hasOwn(amenityNames,a)),
  };
  if (!isValidSpot(spot)) {
    feedback.textContent = "Enter a listing name, neighbourhood and valid hourly rate.";
    return;
  }
  try {
    localStorage.setItem(storageKey, JSON.stringify([spot, ...loadListings()]));
  } catch {
    feedback.textContent = "Your browser could not save this listing.";
    return;
  }
  listing.reset();
  filters.reset();
  render();
  feedback.textContent = "Listing saved. You can find it in Browse parking above.";
});
reservation.addEventListener("input", updateQuote);
reservation.addEventListener("submit", async event => {
  event.preventDefault();
  const spot = selectedSpot;
  const hours = reservationHours();
  const start = parseArrival(reservation.elements.namedItem("arrival").value);
  if (!spot || ![1, 2, 3, 4].includes(hours)) return;
  if (savingReservation) return;
  savingReservation = true;
  updateQuote();
  try {
    const message = await updateSavedReservations(() => {
      const issue = bookingIssue(spot, start, hours);
      if (issue) return issue;
      const entries = loadReservations();
      localStorage.setItem(reservationKey, JSON.stringify([{ id: crypto.randomUUID(), spot, hours, start, status: "reserved", createdAt: Date.now() }, ...entries]));
      return null;
    });
    if (message) {
      announceReservation(message);
      return;
    }
    if (selectedSpot === spot) {
      selectedSpot = null;
      reservation.hidden = true;
    }
    renderReservations();
    if (filters.elements.namedItem("arrival").value) render();
    announceReservation("Demo reservation saved on this device.");
  } catch {
    announceReservation("Your browser could not save this reservation.");
  } finally {
    savingReservation = false;
    updateQuote();
  }
});
window.addEventListener("storage", event => {
  if (event.key === favoritesKey || event.key === storageKey || event.key === reservationKey || event.key === null) render();
  if (event.key === reservationKey || event.key === null) {
    renderReservations();
    updateQuote();
  }
});
render();
renderReservations();
