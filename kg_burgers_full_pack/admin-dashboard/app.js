
(() => {
  const cfg = window.KG_CONFIG || {};

  const sb = window.supabase.createClient(
    cfg.supabaseUrl || "",
    cfg.supabasePublishableKey || ""
  );

  const $ = id => document.getElementById(id);
  let currentUser = null;
  let lastReportRows = [];
  let cachedDrivers = [];
let liveMap = null;
let liveMarkers = {};
let trackingTimer = null;

  // -----------------------------
  // COMMON FUNCTIONS
  // -----------------------------

  function message(id, text, isError = false) {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.style.color = isError ? "#ff7777" : "#f1c232";
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);
  }

  function getValue(...ids) {
    for (const id of ids) {
      const el = $(id);
      if (el) return el.value.trim();
    }
    return "";
  }

  function formatDate(value) {
    if (!value) return "-";
    return new Date(value).toLocaleString();
  }

  // -----------------------------
  // LOGIN AND ADMIN CHECK
  // -----------------------------

  async function showDashboard() {
    const { data: sessionData } = await sb.auth.getSession();
    const session = sessionData.session;

    if (!session) {
      if ($("loginCard")) $("loginCard").classList.remove("hidden");
      if ($("dashboard")) $("dashboard").classList.add("hidden");
      return;
    }

    currentUser = session.user;

    const { data: profile, error } = await sb
      .from("profiles")
      .select("role,is_active")
      .eq("id", currentUser.id)
      .single();

    if (error || !profile || profile.role !== "admin" || !profile.is_active) {
      await sb.auth.signOut();
      message("message", "Admin account එකෙන් Login වන්න.", true);
      return;
    }

    if ($("loginCard")) $("loginCard").classList.add("hidden");
    if ($("dashboard")) $("dashboard").classList.remove("hidden");

    await refresh();
    initializeLiveMap();
await loadLiveTracking();

if (trackingTimer) clearInterval(trackingTimer);

trackingTimer = setInterval(() => {
  loadLiveTracking();
}, 10000);
  }

  if ($("loginBtn")) {
    $("loginBtn").onclick = async () => {
      const email = getValue("loginEmail", "email");
      const password = $("loginPassword")?.value || $("password")?.value || "";

      if (!email || !password) {
        message("message", "Email සහ Password ඇතුළත් කරන්න.", true);
        return;
      }

      message("message", "Logging in...");

      const { error } = await sb.auth.signInWithPassword({
        email,
        password
      });

      if (error) {
        message("message", error.message, true);
        return;
      }

      await showDashboard();
    };
  }

  if ($("logoutBtn")) {
    $("logoutBtn").onclick = async () => {
      await sb.auth.signOut();
      location.reload();
    };
  }

  // -----------------------------
  // LOAD DASHBOARD DATA
  // -----------------------------

  async function refresh() {
    await loadDrivers();
    await loadDeliveries();
  }

  // -----------------------------
  // LOAD DRIVERS
  // -----------------------------

  async function loadDrivers() {
    const { data: drivers, error } = await sb
      .from("drivers")
      .select(`
        id,
        profile_id,
        vehicle_id,
        is_active,
        created_at,
        profiles(full_name,phone,is_active),
        vehicles(registration_no)
      `)
      .order("created_at", { ascending: false });

    if (error) {
      message("driverMessage", error.message, true);
      if ($("driversList")) {
        $("driversList").textContent = "Drivers load කිරීමට නොහැකි විය.";
      }
      return;
    }

    const rows = drivers || [];
    cachedDrivers = rows;

    const activeDrivers = rows.filter(driver =>
      driver.is_active !== false &&
      driver.profiles?.is_active !== false
    );

    // Driver dropdown for delivery creation
    if ($("driverSelect")) {
      $("driverSelect").innerHTML =
        '<option value="">Select Driver</option>' +
        activeDrivers.map(driver => `
          <option value="${esc(driver.id)}">
            ${esc(driver.profiles?.full_name || "Unknown Driver")}
          </option>
        `).join("");
    }

    // Driver list with deactivate button
    if ($("driversList")) {
      if (!rows.length) {
        $("driversList").innerHTML = "<p>No drivers added yet.</p>";
      } else {
        $("driversList").innerHTML = `
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone</th>
                <th>Vehicle</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(driver => {
              const active =
  driver.is_active !== false &&
  driver.profiles?.is_active !== false;

return `
  <tr>
    <td>${esc(driver.profiles?.full_name || "-")}</td>
    <td>${esc(driver.profiles?.phone || "-")}</td>
    <td>${esc(driver.vehicles?.registration_no || "-")}</td>
    <td>${active ? "Active" : "Inactive"}</td>
    <td>
      ${active
        ? `<button class="deactivateDriver"
             data-id="${esc(driver.id)}"
             data-name="${esc(driver.profiles?.full_name || "")}">
             Deactivate
           </button>`
        : `<button class="activateDriver"
             data-id="${esc(driver.id)}"
             data-profile-id="${esc(driver.profile_id)}">
             Activate
           </button>`
      }
    </td>
  </tr>
`;
              }).join("")}
            </tbody>
          </table>
        `;
      }
    }

    // Optional dashboard statistics
    if ($("totalDrivers")) $("totalDrivers").textContent = rows.length;
    if ($("activeDrivers")) $("activeDrivers").textContent = activeDrivers.length;
  }

  // -----------------------------
  // ADD NEW DRIVER
  // -----------------------------

  if ($("addDriverBtn")) {
    $("addDriverBtn").onclick = async () => {
      const full_name = getValue("driverName");
      const phone = getValue("driverPhone");
      const email = getValue("driverEmail");
      const password = $("driverPassword")?.value || "";
      const preferred_language = getValue("driverLanguage") || "en";

      if (!full_name || !phone || !email || !password) {
        message("driverMessage", "සියලු විස්තර ඇතුළත් කරන්න.", true);
        return;
      }

      if (password.length < 8) {
        message("driverMessage", "Password එක අවම වශයෙන් අකුරු 8ක් විය යුතුයි.", true);
        return;
      }

      const button = $("addDriverBtn");
      button.disabled = true;
      message("driverMessage", "Driver account එක සාදමින්...");

      try {
        const { data, error } = await sb.functions.invoke("create-driver", {
          body: {
            full_name,
            phone,
            email,
            password,
            preferred_language
          }
        });

        if (error) throw error;
        if (data?.error) throw new Error(data.error);

        message("driverMessage", "Driver account එක සාර්ථකව සාදන ලදී.");

        $("driverName").value = "";
        $("driverPhone").value = "";
        $("driverEmail").value = "";
        $("driverPassword").value = "";

        await refresh();

      } catch (error) {
        message("driverMessage", error.message || "Driver add කිරීම අසාර්ථකයි.", true);
      } finally {
        button.disabled = false;
      }
    };
  }

 
  // -----------------------------
  // ACTIVATE / DEACTIVATE DRIVER
  // -----------------------------

  if ($("driversList")) {
    $("driversList").addEventListener("click", async event => {

      const activateButton = event.target.closest(".activateDriver");
      const deactivateButton = event.target.closest(".deactivateDriver");

      if (!activateButton && !deactivateButton) return;

      const button = activateButton || deactivateButton;
      const driverId = button.dataset.id;

      button.disabled = true;

      try {
        // ACTIVATE DRIVER
        if (activateButton) {
          const profileId = activateButton.dataset.profileId;

          if (!confirm("මෙම Driver නැවත Active කරන්නද?")) {
            button.disabled = false;
            return;
          }

          // Activate profile
          const { error: profileError } = await sb
            .from("profiles")
            .update({ is_active: true })
            .eq("id", profileId);

          if (profileError) throw profileError;

          // Activate driver
          const { error: driverError } = await sb
            .from("drivers")
            .update({
              is_active: true,
              archived_at: null
            })
            .eq("id", driverId);

          if (driverError) {
            // Restore inactive profile if driver update fails
            await sb
              .from("profiles")
              .update({ is_active: false })
              .eq("id", profileId);

            throw driverError;
          }

          alert("Driver නැවත Active කරන ලදී!");
          await refresh();
          return;
        }

        // DEACTIVATE DRIVER
        const driverName = button.dataset.name || "මෙම Driver";

        if (!confirm(`${driverName} Deactivate කරන්නද?`)) {
          button.disabled = false;
          return;
        }

        const { data: driver, error: findError } = await sb
          .from("drivers")
          .select("id,profile_id")
          .eq("id", driverId)
          .single();

        if (findError) throw findError;

        const { error: driverError } = await sb
          .from("drivers")
          .update({
            is_active: false,
            archived_at: new Date().toISOString()
          })
          .eq("id", driverId);

        if (driverError) throw driverError;

        const { error: profileError } = await sb
          .from("profiles")
          .update({ is_active: false })
          .eq("id", driver.profile_id);

        if (profileError) throw profileError;

        alert("Driver Deactivate කරන ලදී.");
        await refresh();

      } catch (error) {
        alert("Error: " + error.message);
        button.disabled = false;
      }
    });
  }

  
// -----------------------------
// LIVE DRIVER TRACKING
// -----------------------------

function initializeLiveMap() {
  if (liveMap || !window.L || !$("liveMap")) return;

  liveMap = L.map("liveMap").setView([7.8731, 80.7718], 8);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(liveMap);
}

async function loadLiveTracking() {
  if (!currentUser) return;

  initializeLiveMap();

  const list = $("liveDriverList");
  const status = $("trackingMessage");

  if (!liveMap || !list) return;

  const { data: points, error } = await sb
    .from("location_points")
    .select("driver_id, latitude, longitude, recorded_at")
    .order("recorded_at", { ascending: false })
    .limit(1000);

  if (error) {
    if (status) {
      status.textContent = "Tracking Error: " + error.message;
    }
    return;
  }

  const latest = new Map();

  (points || []).forEach(point => {
    if (!latest.has(point.driver_id)) {
      latest.set(point.driver_id, point);
    }
  });

  const drivers = cachedDrivers || [];
  const bounds = [];

  list.innerHTML = drivers.map(driver => {
    const point = latest.get(driver.id);
    const name = driver.profiles?.full_name || "Unknown Driver";

    if (!point) {
      return `
        <p>
          <b>${esc(name)}</b> -
          <span style="color:orange">No GPS Location</span>
        </p>
      `;
    }

    const lat = Number(point.latitude);
    const lng = Number(point.longitude);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return `<p>${esc(name)} - Invalid GPS data</p>`;
    }

    bounds.push([lat, lng]);

    if (!liveMarkers[driver.id]) {
      liveMarkers[driver.id] = L.marker([lat, lng])
        .addTo(liveMap)
        .bindPopup("");
    } else {
      liveMarkers[driver.id].setLatLng([lat, lng]);
    }

    liveMarkers[driver.id].setPopupContent(`
      <b>${esc(name)}</b><br>
      Last update: ${esc(formatDate(point.recorded_at))}
    `);

    return `
      <p>
        <b>${esc(name)}</b> -
        <span style="color:#20c878">GPS Available</span><br>
        Last update: ${esc(formatDate(point.recorded_at))}
      </p>
    `;
  }).join("");

  // Remove markers for drivers without a current location.
  Object.keys(liveMarkers).forEach(id => {
    if (!latest.has(id)) {
      liveMap.removeLayer(liveMarkers[id]);
      delete liveMarkers[id];
    }
  });

  if (bounds.length) {
    liveMap.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
    if (status) status.textContent = "Driver locations updated.";
  } else {
    if (status) status.textContent = "No GPS locations received yet.";
  }
}
  // -----------------------------
  // LOAD DELIVERIES
  // -----------------------------

  async function loadDeliveries() {
    const { data: deliveries, error } = await sb
      .from("deliveries")
      .select(`
        id,
        customer_name,
        customer_phone,
        delivery_address,
        status,
        driver_id,
        created_at,
        drivers(profiles(full_name))
      `)
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      if ($("deliveriesList")) {
        $("deliveriesList").textContent = error.message;
      }
      return;
    }

    const rows = deliveries || [];

    if ($("deliveriesList")) {
      if (!rows.length) {
        $("deliveriesList").innerHTML = "<p>No deliveries yet.</p>";
      } else {
        $("deliveriesList").innerHTML = `
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Phone</th>
                <th>Address</th>
                <th>Driver</th>
                <th>Status</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(delivery => `
                <tr>
                  <td>${esc(delivery.customer_name)}</td>
                  <td>${esc(delivery.customer_phone)}</td>
                  <td>${esc(delivery.delivery_address)}</td>
                  <td>${esc(delivery.drivers?.profiles?.full_name || "-")}</td>
                  <td>${esc(delivery.status)}</td>
                  <td>${esc(formatDate(delivery.created_at))}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        `;
      }
    }
  }

  // -----------------------------
  // CREATE DELIVERY
  // -----------------------------

  if ($("createDelivery")) {
    $("createDelivery").onclick = async () => {
      const customer_name = getValue("customerName", "deliveryCustomer", "deliveryName");
      const customer_phone = getValue("customerPhone", "deliveryPhone");
      const delivery_address = getValue("deliveryAddress", "customerAddress");
      const driver_id = getValue("driverSelect", "deliveryDriver");

      if (!customer_name || !customer_phone || !delivery_address || !driver_id) {
        message("deliveryMessage", "Customer විස්තර සහ Driver තෝරන්න.", true);
        return;
      }

      const button = $("createDelivery");
      button.disabled = true;
      message("deliveryMessage", "Creating delivery...");

      try {
        const { error } = await sb.from("deliveries").insert({
          customer_name,
          customer_phone,
          delivery_address,
          driver_id,
          status: "assigned",
          created_by: currentUser.id
        });

        if (error) throw error;

        message("deliveryMessage", "Delivery එක සාර්ථකව සාදන ලදී.");

        ["customerName", "deliveryCustomer", "deliveryName",
         "customerPhone", "deliveryPhone",
         "deliveryAddress", "customerAddress"].forEach(id => {
          if ($(id)) $(id).value = "";
        });

        if ($("driverSelect")) $("driverSelect").value = "";

        await refresh();

      } catch (error) {
        message("deliveryMessage", error.message, true);
      } finally {
        button.disabled = false;
      }
    };
  }

  // -----------------------------
  // REPORT DATE SETTINGS
  // -----------------------------

  function dateInputValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function setReportDates() {
    const period = $("reportPeriod")?.value || "daily";
    const now = new Date();

    let start = new Date(now);
    let end = new Date(now);

    if (period === "weekly") {
      const day = (now.getDay() + 6) % 7;
      start.setDate(now.getDate() - day);
    } else if (period === "monthly") {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
    }

    if (period !== "custom") {
      if ($("reportStart")) $("reportStart").value = dateInputValue(start);
      if ($("reportEnd")) $("reportEnd").value = dateInputValue(end);
    }

    if ($("reportStart")) $("reportStart").disabled = period !== "custom";
    if ($("reportEnd")) $("reportEnd").disabled = period !== "custom";
  }

  if ($("reportPeriod")) {
    $("reportPeriod").addEventListener("change", setReportDates);
  }

  setReportDates();

  // -----------------------------
  // GENERATE REPORT
  // -----------------------------

  async function generateReport() {
    const startValue = $("reportStart")?.value;
    const endValue = $("reportEnd")?.value;

    if (!startValue || !endValue) {
      message("reportMessage", "Start Date සහ End Date තෝරන්න.", true);
      return;
    }

    if (startValue > endValue) {
      message("reportMessage", "Start Date එක End Date එකට පෙර විය යුතුයි.", true);
      return;
    }

    message("reportMessage", "Report එක සකස් කරමින්...");

    const startDate = new Date(`${startValue}T00:00:00`);
    const endDate = new Date(`${endValue}T00:00:00`);
    endDate.setDate(endDate.getDate() + 1);

    const { data: deliveries, error } = await sb
      .from("deliveries")
      .select(`
        id,
        customer_name,
        customer_phone,
        delivery_address,
        status,
        driver_id,
        created_at,
        drivers(profiles(full_name))
      `)
      .gte("created_at", startDate.toISOString())
      .lt("created_at", endDate.toISOString())
      .order("created_at", { ascending: false });

    if (error) {
      message("reportMessage", error.message, true);
      return;
    }

    lastReportRows = deliveries || [];

    const total = lastReportRows.length;
    const delivered = lastReportRows.filter(d => d.status === "delivered").length;
    const cancelled = lastReportRows.filter(d => d.status === "cancelled").length;
    const pending = total - delivered - cancelled;

    if ($("reportRange")) {
      $("reportRange").textContent = `${startValue} to ${endValue}`;
    }
    if ($("reportTotal")) $("reportTotal").textContent = total;
    if ($("reportDelivered")) $("reportDelivered").textContent = delivered;
    if ($("reportPending")) $("reportPending").textContent = pending;
    if ($("reportCancelled")) $("reportCancelled").textContent = cancelled;

    // Driver-wise report
    const driverTotals = {};

    lastReportRows.forEach(delivery => {
      const name = delivery.drivers?.profiles?.full_name || "Unassigned";
      driverTotals[name] = (driverTotals[name] || 0) + 1;
    });

    if ($("driverReport")) {
      const driverRows = Object.entries(driverTotals);

      $("driverReport").innerHTML = driverRows.length
        ? `
          <table>
            <thead><tr><th>Driver</th><th>Total Deliveries</th></tr></thead>
            <tbody>
              ${driverRows.map(([name, count]) => `
                <tr><td>${esc(name)}</td><td>${count}</td></tr>
              `).join("")}
            </tbody>
          </table>
        `
        : "<p>No driver records for this period.</p>";
    }

    // Delivery detail report
    if ($("orderReport")) {
      $("orderReport").innerHTML = total
        ? `
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Phone</th>
                <th>Driver</th>
                <th>Status</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              ${lastReportRows.map(delivery => `
                <tr>
                  <td>${esc(delivery.customer_name)}</td>
                  <td>${esc(delivery.customer_phone)}</td>
                  <td>${esc(delivery.drivers?.profiles?.full_name || "Unassigned")}</td>
                  <td>${esc(delivery.status)}</td>
                  <td>${esc(formatDate(delivery.created_at))}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        `
        : "<p>No deliveries found for this period.</p>";
    }

    message("reportMessage", "Report එක සාර්ථකව සකස් කළා.");
  }

  if ($("generateReport")) {
    $("generateReport").onclick = generateReport;
  }

  // -----------------------------
  // EXPORT REPORT AS CSV
  // -----------------------------

  if ($("exportReport")) {
    $("exportReport").onclick = () => {
      if (!lastReportRows.length) {
        message("reportMessage", "Download කිරීමට Report එකක් පළමුව Generate කරන්න.", true);
        return;
      }

      const headings = [
        "Customer Name",
        "Customer Phone",
        "Delivery Address",
        "Driver",
        "Status",
        "Date"
      ];

      const csvRows = lastReportRows.map(delivery => [
        delivery.customer_name,
        delivery.customer_phone,
        delivery.delivery_address,
        delivery.drivers?.profiles?.full_name || "Unassigned",
        delivery.status,
        formatDate(delivery.created_at)
      ]);

      const csv = [headings, ...csvRows]
        .map(row => row.map(value =>
          `"${String(value ?? "").replace(/"/g, '""')}"`
        ).join(","))
        .join("\r\n");

      const blob = new Blob(["\uFEFF" + csv], {
        type: "text/csv;charset=utf-8;"
      });

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = `KG_BURGERS_Report_${dateInputValue(new Date())}.csv`;
      link.click();

      URL.revokeObjectURL(url);
    };
  }

  // -----------------------------
  // START APPLICATION
  // -----------------------------

  sb.auth.getSession().then(({ data }) => {
    if (data.session) {
      showDashboard();
    }
  });

})();
