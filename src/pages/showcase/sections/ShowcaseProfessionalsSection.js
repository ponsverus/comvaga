import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { getAvailabilityForDay, getWeekSummary, normalizeProfessionalAvailability } from "../../dashboard/utils.js";
const PROFESSIONALS_PER_PAGE = 3;
function StarChar({ size = 16, className = "text-primary" }) {
	const sizeClass = size === 15 ? "text-[15px]" : size === 18 ? "text-lg" : "text-base";
	return /* @__PURE__ */ React.createElement("span", {
		className: `${className} ${sizeClass} leading-none`,
		"aria-hidden": "true"
	}, "★");
}
export default function ShowcaseProfessionalsDashboardSection({ cards, counterSingular, counterPlural }) {
	const [page, setPage] = useState(0);
	const totalPages = Math.ceil(cards.length / PROFESSIONALS_PER_PAGE);
	const start = page * PROFESSIONALS_PER_PAGE;
	const items = cards.slice(start, start + PROFESSIONALS_PER_PAGE);
	const touchStartRef = useRef(null);
	useEffect(() => {
		const lastValidPage = Math.max(0, totalPages - 1);
		setPage((prev) => Math.min(prev, lastValidPage));
	}, [totalPages]);
	const goPrev = () => setPage((p) => Math.max(0, p - 1));
	const goNext = () => setPage((p) => Math.min(totalPages - 1, p + 1));
	const handleTouchStart = (event) => {
		const touch = event.touches?.[0];
		if (!touch) return;
		touchStartRef.current = {
			x: touch.clientX,
			y: touch.clientY
		};
	};
	const handleTouchEnd = (event) => {
		const start = touchStartRef.current;
		const touch = event.changedTouches?.[0];
		touchStartRef.current = null;
		if (!start || !touch || totalPages <= 1) return;
		const dx = touch.clientX - start.x;
		const dy = touch.clientY - start.y;
		if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
		if (dx < 0) goNext();
		else goPrev();
	};
	return /* @__PURE__ */ React.createElement("section", { className: "py-12 px-4 sm:px-6 lg:px-8 bg-vcard2" }, /* @__PURE__ */ React.createElement("div", { className: "max-w-7xl mx-auto" }, /* @__PURE__ */ React.createElement("h2", { className: "text-2xl sm:text-3xl font-normal mb-6" }, "Profissionais"), /* @__PURE__ */ React.createElement("div", {
		className: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 items-start",
		onTouchStart: handleTouchStart,
		onTouchEnd: handleTouchEnd
	}, items.map((prof) => {
		const availability = normalizeProfessionalAvailability(prof);
		const todayAvailability = getAvailabilityForDay(availability, prof.todayDow);
		const breakStart = todayAvailability?.break_start_time ? String(todayAvailability.break_start_time).slice(0, 5) : null;
		const breakEnd = todayAvailability?.break_end_time ? String(todayAvailability.break_end_time).slice(0, 5) : null;
		const breakText = prof.todayDow == null ? null : (breakStart && breakEnd ? `PAUSA ${breakStart} - ${breakEnd}` : "SEM PAUSA");
		const statusLabelRaw = prof.status?.label || "-";
		const statusLabelView = statusLabelRaw;
		return /* @__PURE__ */ React.createElement("div", {
			key: prof.id,
			className: "relative bg-vcard border border-vborder rounded-custom p-5 transition-all hover:border-vprimary/50 self-start"
		}, /* @__PURE__ */ React.createElement("div", { className: "flex items-start gap-3 mb-3" }, prof.avatarUrl ? /* @__PURE__ */ React.createElement("div", { className: "w-12 h-12 rounded-custom overflow-hidden border border-vborder bg-vcard2 shrink-0" }, /* @__PURE__ */ React.createElement("img", {
			src: prof.avatarUrl,
			alt: prof.name,
			className: "w-full h-full object-cover"
		})) : /* @__PURE__ */ React.createElement("div", { className: "w-12 h-12 bg-vprimary rounded-custom flex items-center justify-center text-xl font-normal text-vprimary-text shrink-0" }, prof.name?.[0] || "P"), /* @__PURE__ */ React.createElement("div", { className: "flex-1 min-w-0" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-start justify-between gap-3" }, /* @__PURE__ */ React.createElement("h3", { className: "min-w-0 font-normal uppercase text-vtext" }, prof.name), prof.reviewSummary?.average && /* @__PURE__ */ React.createElement("div", { className: "inline-flex shrink-0 items-center gap-1 text-vprimary" }, /* @__PURE__ */ React.createElement(StarChar, {
			size: 15,
			className: "text-yellow-400"
		}), /* @__PURE__ */ React.createElement("span", { className: "text-sm font-normal leading-none" }, prof.reviewSummary.average))), prof.status?.label && /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2 mt-1" }, /* @__PURE__ */ React.createElement("span", { className: `w-2.5 h-2.5 rounded-full shrink-0 ${prof.status.color || "bg-gray-500"}` }), /* @__PURE__ */ React.createElement("span", { className: "text-xs text-vsub font-normal uppercase" }, statusLabelView)), prof.occupationLabel && /* @__PURE__ */ React.createElement("p", { className: "text-xs text-vmuted mt-1" }, prof.occupationLabel), prof.years_experience != null && /* @__PURE__ */ React.createElement("p", { className: "text-xs text-vmuted mt-1" }, prof.years_experience, " ANOS DE EXPERIÊNCIA"))), /* @__PURE__ */ React.createElement("div", { className: "text-sm text-vsub mb-3" }, prof.totalServices, " ", prof.totalServices === 1 ? counterSingular : counterPlural), (breakText ? /* @__PURE__ */ React.createElement("div", { className: "text-xs text-vmuted mb-3" }, /* @__PURE__ */ React.createElement(Clock, { className: "w-4 h-4 inline mr-1" }), breakText) : null), /* @__PURE__ */ React.createElement("div", { className: "text-xs text-vmuted mb-1" }, getWeekSummary(availability, prof.todayDow).map((day, idx, arr) => {
			const item = day.item;
			const is_active = day.is_active;
			const isToday = day.highlighted;
			const cl = isToday ? "text-vprimary" : is_active ? "text-vsub" : "text-vmuted/60";
			const text = item ? `${day.label}${isToday && is_active ? ` • ${String(item.start_time || "08:00").slice(0, 5)} - ${String(item.end_time || "18:00").slice(0, 5)}` : ""}` : day.label;
			return /* @__PURE__ */ React.createElement(React.Fragment, { key: day.value }, /* @__PURE__ */ React.createElement("span", { className: cl }, text), idx < arr.length - 1 && /* @__PURE__ */ React.createElement("span", { className: "mx-1 text-vmuted/60" }, "•"));
		})));
	})), totalPages > 1 && /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-center gap-4 mt-6" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		onClick: goPrev,
		disabled: page === 0,
		className: "inline-flex h-7 w-7 items-center justify-center rounded-full bg-transparent border border-vborder text-vmuted transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:border-vsub hover:text-vtext"
	}, /* @__PURE__ */ React.createElement(ChevronLeft, { className: "w-4 h-4" })), /* @__PURE__ */ React.createElement("div", { className: "flex items-center justify-center gap-3" }, Array.from({ length: totalPages }).map((_, i) => /* @__PURE__ */ React.createElement("button", {
		type: "button",
		key: i,
		onClick: () => setPage(i),
		className: ["rounded-full transition-all duration-300", i === page ? "w-4 h-2 bg-vprimary" : "w-2 h-2 bg-vborder hover:bg-vsub/40"].join(" "),
		"aria-label": `Página ${i + 1}`
	}))), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		onClick: goNext,
		disabled: page === totalPages - 1,
		className: "inline-flex h-7 w-7 items-center justify-center rounded-full bg-transparent border border-vborder text-vmuted transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:border-vsub hover:text-vtext"
	}, /* @__PURE__ */ React.createElement(ChevronRight, { className: "w-4 h-4" })))));
}
