const motorStatusEl = document.getElementById("motor-status");
const detectionsBody = document.getElementById("detections-body");
const latestDetectionEl = document.getElementById("latest-detection");
const motorButtons = document.querySelectorAll("[data-motor-action]");
const activeMotorActions = new Set();
let lastSentPayload = null;

async function fetchJSON(url, options = {}) {
    const response = await fetch(url, {
        headers: { "Content-Type": "application/json" },
        ...options,
    });
    if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.message || `Request failed (${response.status})`);
    }
    return response.json();
}

function setMotorButtonsDisabled(disabled) {
    motorButtons.forEach((button) => {
        button.disabled = disabled;
        if (disabled) {
            button.classList.add("opacity-50", "cursor-not-allowed");
        } else {
            button.classList.remove("opacity-50", "cursor-not-allowed");
        }
    });
}

async function refreshStatus() {
    try {
        const status = await fetchJSON("/api/status");
        const motorControl = status.motor_control || {};
        const enabled = Boolean(motorControl.enabled);
        if (!enabled) {
            if (motorStatusEl) {
                motorStatusEl.textContent = "Motor control disabled. Check Firebase configuration.";
            }
            setMotorButtonsDisabled(true);
        } else {
            if (motorStatusEl && (!motorStatusEl.textContent || motorStatusEl.textContent.includes("disabled"))) {
                motorStatusEl.textContent = "Awaiting command.";
            }
            setMotorButtonsDisabled(false);
        }

        if (latestDetectionEl) {
            const latest = status.latest_detection;
            if (latest) {
                const confidence = latest.confidence != null ? `${(latest.confidence * 100).toFixed(1)}%` : "n/a";
                latestDetectionEl.textContent = `${latest.class_name} (${confidence}) at ${latest.captured_at}`;
            } else {
                latestDetectionEl.textContent = "No detections available yet.";
            }
        }
    } catch (error) {
        console.error(error);
        if (latestDetectionEl) {
            latestDetectionEl.textContent = `Status unavailable: ${error.message}`;
        }
    }
}

async function refreshDetections() {
    try {
        const detections = await fetchJSON("/api/detections");
        if (!detections.length) {
            detectionsBody.innerHTML = '<tr><td colspan="6" class="px-4 py-6 text-center text-slate-400">No detections yet.</td></tr>';
            return;
        }
        detectionsBody.innerHTML = detections
            .map((det) => {
                const confidence = det.confidence != null ? `${(det.confidence * 100).toFixed(1)}%` : "";
                const preview = det.cloudinary_url
                    ? `<img src="${det.cloudinary_url}" alt="${det.class_name ?? ""}" class="h-16 w-16 object-cover rounded"/>`
                    : "";
                const documentId = det.id || det.firebase_document_id || "";
                const cloudinaryId = det.cloudinary_public_id || "";
                const actions =
                    documentId
                        ? `<button class="px-3 py-1 rounded bg-rose-600 text-white text-xs hover:bg-rose-700"
                                   data-action="delete-detection"
                                   data-id="${documentId}"
                                   data-cloudinary="${cloudinaryId}">
                               Delete
                           </button>`
                        : "";
                return `
                    <tr>
                        <td>${det.class_name ?? ""}</td>
                        <td>${confidence}</td>
                        <td>${det.captured_at ?? ""}</td>
                        <td>${preview}</td>
                        <td>${cloudinaryId}</td>
                        <td>${actions}</td>
                    </tr>
                `;
            })
            .join("\n");
    } catch (error) {
        console.error(error);
        alert(`Failed to load detections: ${error.message}`);
    }
}

function getMotorPayloadFromActive() {
    const payload = {
        forward: activeMotorActions.has("forward"),
        reverse: activeMotorActions.has("reverse"),
        left: activeMotorActions.has("left"),
        right: activeMotorActions.has("right"),
        stop: false,
    };

    if (!payload.forward && !payload.reverse && !payload.left && !payload.right) {
        payload.stop = true;
    }

    return payload;
}

function payloadEquals(left, right) {
    if (!left || !right) {
        return false;
    }
    return (
        left.forward === right.forward &&
        left.reverse === right.reverse &&
        left.left === right.left &&
        left.right === right.right &&
        left.stop === right.stop
    );
}

function setMutuallyExclusive(action) {
    if (action === "forward") {
        activeMotorActions.delete("reverse");
    } else if (action === "reverse") {
        activeMotorActions.delete("forward");
    } else if (action === "left") {
        activeMotorActions.delete("right");
    } else if (action === "right") {
        activeMotorActions.delete("left");
    }
}

async function sendMotorCommandFromState() {
    const payload = getMotorPayloadFromActive();
    if (payloadEquals(payload, lastSentPayload)) {
        return;
    }
    lastSentPayload = payload;
    setMotorButtonsDisabled(true);
    if (motorStatusEl) {
        const activeList = ["forward", "reverse", "left", "right"].filter((key) => payload[key]);
        const label = payload.stop ? "stop" : activeList.join(" + ");
        motorStatusEl.textContent = `Sending "${label}" command...`;
    }
    try {
        await fetchJSON("/api/motor-control", {
            method: "POST",
            body: JSON.stringify(payload),
        });
        if (motorStatusEl) {
            const activeList = ["forward", "reverse", "left", "right"].filter((key) => payload[key]);
            const label = payload.stop ? "stop" : activeList.join(" + ");
            motorStatusEl.textContent = `Last command: ${label || "stop"}`;
        }
    } catch (error) {
        console.error(error);
        if (motorStatusEl) {
            motorStatusEl.textContent = `Failed to send command: ${error.message}`;
        }
        alert(`Failed to update motor command: ${error.message}`);
    } finally {
        setMotorButtonsDisabled(false);
    }
}

function toggleMotorAction(action) {
    if (!action) {
        return;
    }
    if (action === "stop") {
        activeMotorActions.clear();
        sendMotorCommandFromState();
        return;
    }
    if (activeMotorActions.has(action)) {
        activeMotorActions.delete(action);
    } else {
        setMutuallyExclusive(action);
        activeMotorActions.add(action);
    }
    sendMotorCommandFromState();
}

motorButtons.forEach((button) => {
    const action = button.getAttribute("data-motor-action");
    if (!action) {
        return;
    }
    button.addEventListener("click", () => {
        toggleMotorAction(action);
    });
});

document.getElementById("refresh-detections").addEventListener("click", () => refreshDetections());

detectionsBody.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-action='delete-detection']");
    if (!button) {
        return;
    }
    const documentId = button.getAttribute("data-id");
    const cloudinaryId = button.getAttribute("data-cloudinary");
    if (!documentId) {
        return;
    }
    const confirmDelete = window.confirm("Delete this detection from Firestore and Cloudinary?");
    if (!confirmDelete) {
        return;
    }
    try {
        await fetchJSON(`/api/detections/${encodeURIComponent(documentId)}`, {
            method: "DELETE",
            body: JSON.stringify({ cloudinary_id: cloudinaryId }),
        });
        await refreshDetections();
    } catch (error) {
        console.error(error);
        alert(`Failed to delete detection: ${error.message}`);
    }
});

refreshStatus();
refreshDetections();
setInterval(refreshStatus, 3000);
setInterval(refreshDetections, 3000);
