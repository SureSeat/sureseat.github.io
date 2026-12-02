(function () {
  "use strict";

  const CITIES = ["Bengaluru", "Chennai", "Kochi", "Hyderabad", "Mumbai", "Pune"];

  const OPERATORS = [
    { name: "Pearl State Travels", type: "AC Sleeper", depart: "21:30", arrive: "05:45", price: 1249 },
    { name: "Ghats Express", type: "Volvo Multi-Axle AC", depart: "22:15", arrive: "06:20", price: 1399 },
    { name: "Deccan Nightliner", type: "AC Sleeper", depart: "20:45", arrive: "05:10", price: 1099 },
    { name: "Coastal Link", type: "AC Seater", depart: "08:00", arrive: "16:30", price: 799 },
    { name: "Peninsula Coaches", type: "Non-AC Seater", depart: "14:30", arrive: "22:15", price: 649 },
  ];

  const form = document.getElementById("search-form");
  const fromInput = document.getElementById("from-city");
  const toInput = document.getElementById("to-city");
  const dateInput = document.getElementById("travel-date");
  const formError = document.getElementById("form-error");
  const results = document.getElementById("results");
  const resultsTitle = document.getElementById("results-title");
  const busList = document.getElementById("bus-list");
  const swapBtn = document.getElementById("swap-cities");
  const menuToggle = document.querySelector(".menu-toggle");
  const nav = document.getElementById("site-nav");
  const modal = document.getElementById("seat-modal");
  const seatMap = document.getElementById("seat-map");
  const seatMsg = document.getElementById("seat-msg");
  const seatTitle = document.getElementById("seat-title");
  const confirmSeats = document.getElementById("confirm-seats");

  let selectedSeats = new Set();
  let currentOperator = "";

  function formatDateInput(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function formatDisplayDate(iso) {
    if (!iso) return "";
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }

  function formatINR(n) {
    return "₹" + n.toLocaleString("en-IN");
  }

  function setDefaultDate() {
    const today = new Date();
    const min = formatDateInput(today);
    dateInput.min = min;
    if (!dateInput.value) {
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      dateInput.value = formatDateInput(tomorrow);
    }
  }

  function showError(message) {
    formError.textContent = message;
    formError.classList.add("is-visible");
  }

  function clearError() {
    formError.textContent = "";
    formError.classList.remove("is-visible");
  }

  function titleCaseCity(value) {
    const trimmed = value.trim();
    const match = CITIES.find(function (c) {
      return c.toLowerCase() === trimmed.toLowerCase();
    });
    return match || trimmed;
  }

  function renderBuses(from, to, date) {
    resultsTitle.textContent =
      "Sample buses · " + from + " to " + to + " · " + formatDisplayDate(date);

    const html = OPERATORS.map(function (bus, index) {
      const fare = bus.price + (index % 2 === 0 ? 0 : 50);
      return (
        '<article class="bus-card">' +
          "<div>" +
            '<p class="bus-operator">' + bus.name + "</p>" +
            '<p class="bus-meta">' + bus.type + " · Sample operator</p>" +
          "</div>" +
          '<div class="bus-times">' +
            "<strong>" + bus.depart + "</strong>" +
            '<span class="sep">depart</span>' +
            "<strong>" + bus.arrive + "</strong>" +
            '<span class="sep">arrive (next morning if overnight)</span>' +
          "</div>" +
          '<div class="bus-price">' +
            '<span class="amount">' + formatINR(fare) + "</span>" +
            '<p class="hint">Example fare · demo only</p>' +
            '<button class="btn btn-navy" type="button" data-select-seats="' +
              encodeURIComponent(bus.name) +
            '">Select seats</button>' +
          "</div>" +
        "</article>"
      );
    }).join("");

    busList.innerHTML = html;
    results.hidden = false;
    results.classList.add("is-open");
    results.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    clearError();

    const from = titleCaseCity(fromInput.value);
    const to = titleCaseCity(toInput.value);
    const date = dateInput.value;

    if (!from || !to || !date) {
      showError("Please choose a from city, to city, and travel date.");
      return;
    }
    if (from.toLowerCase() === to.toLowerCase()) {
      showError("From and To need to be different cities.");
      return;
    }

    fromInput.value = from;
    toInput.value = to;
    renderBuses(from, to, date);
  });

  swapBtn.addEventListener("click", function () {
    const a = fromInput.value;
    fromInput.value = toInput.value;
    toInput.value = a;
  });

  document.querySelectorAll(".route-card").forEach(function (card) {
    card.addEventListener("click", function (event) {
      event.preventDefault();
      fromInput.value = card.getAttribute("data-from");
      toInput.value = card.getAttribute("data-to");
      document.getElementById("search").scrollIntoView({ behavior: "smooth", block: "start" });
      fromInput.focus();
    });
  });

  function closeMenu() {
    nav.classList.remove("is-open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open menu");
  }

  menuToggle.addEventListener("click", function () {
    const open = nav.classList.toggle("is-open");
    menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
    menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  });

  nav.querySelectorAll("a").forEach(function (link) {
    link.addEventListener("click", closeMenu);
  });

  function takenSeats() {
    return new Set([3, 7, 8, 14]);
  }

  function renderSeatMap() {
    const taken = takenSeats();
    selectedSeats = new Set();
    seatMsg.classList.remove("is-visible");
    seatMsg.textContent = "";
    const buttons = [];
    for (let i = 1; i <= 16; i += 1) {
      const disabled = taken.has(i) ? " disabled" : "";
      buttons.push(
        '<button class="seat" type="button" data-seat="' +
          i +
          '"' +
          disabled +
          ' aria-pressed="false" aria-label="Seat ' +
          i +
          (taken.has(i) ? ", taken" : "") +
          '">' +
          i +
          "</button>"
      );
    }
    seatMap.innerHTML = buttons.join("");
  }

  function openModal(operatorName) {
    currentOperator = operatorName;
    seatTitle.textContent = "Select seats · " + operatorName;
    renderSeatMap();
    modal.hidden = false;
    modal.classList.add("is-open");
    document.body.classList.add("modal-open");
    confirmSeats.focus();
  }

  function closeModal() {
    modal.classList.remove("is-open");
    modal.hidden = true;
    document.body.classList.remove("modal-open");
  }

  busList.addEventListener("click", function (event) {
    const button = event.target.closest("[data-select-seats]");
    if (!button) return;
    openModal(decodeURIComponent(button.getAttribute("data-select-seats")));
  });

  seatMap.addEventListener("click", function (event) {
    const button = event.target.closest(".seat");
    if (!button || button.disabled) return;
    const id = button.getAttribute("data-seat");
    if (selectedSeats.has(id)) {
      selectedSeats.delete(id);
      button.classList.remove("is-selected");
      button.setAttribute("aria-pressed", "false");
    } else {
      selectedSeats.add(id);
      button.classList.add("is-selected");
      button.setAttribute("aria-pressed", "true");
    }
  });

  confirmSeats.addEventListener("click", function () {
    if (selectedSeats.size === 0) {
      seatMsg.textContent = "Choose at least one available seat to continue.";
      seatMsg.classList.add("is-visible");
      return;
    }
    const seats = Array.from(selectedSeats)
      .sort(function (a, b) { return Number(a) - Number(b); })
      .join(", ");
    seatMsg.textContent =
      "This is a demo — no booking is placed. You selected seat" +
      (selectedSeats.size > 1 ? "s " : " ") +
      seats +
      " on " +
      currentOperator +
      ".";
    seatMsg.classList.add("is-visible");
  });

  modal.addEventListener("click", function (event) {
    if (event.target.closest("[data-close-modal]")) {
      closeModal();
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && modal.classList.contains("is-open")) {
      closeModal();
    }
  });

  setDefaultDate();
})();
