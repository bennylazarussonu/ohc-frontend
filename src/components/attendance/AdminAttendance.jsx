
import { useEffect, useState } from "react";
import DeviationReview from "./DeviationReview";
import RosterManagement from "./RosterManagement";
import api from "../../api/axios";

function AdminAttendance() {
    const [month, setMonth] = useState(() => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    });

    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [activeTab, setActiveTab] = useState("report");

    const fetchReport = async () => {
        try {
            setLoading(true);
            setError("");

            const res = await api.get("/api/attendance/admin/monthly-report", {
                params: { month },
            });

            setReport(res.data);
        } catch (err) {
            console.error("Attendance report error:", err);
            setError(
                err.response?.data?.message || "Failed to load attendance report"
            );
            setReport(null);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchReport();
    }, [month]);

    const totals = report?.totals || {};

    const summaryCards = [
        { label: "Total Users", value: report?.total_users ?? 0 },
        { label: "Scheduled Days", value: totals.scheduled_days ?? 0 },
        { label: "Present Days", value: totals.present_days ?? 0 },
        { label: "Absent Days", value: totals.absent_days ?? 0 },
        { label: "Incomplete", value: totals.incomplete_days ?? 0 },
        { label: "Pending Reviews", value: totals.pending_reviews ?? 0 },
    ];

    return (
        <div className="w-full space-y-5">

            <div className="flex gap-2 bg-gray-800 p-2 rounded-lg">
                <button
                    onClick={() => setActiveTab("report")}
                    className={`px-4 py-2 rounded text-sm ${activeTab === "report" ? "bg-blue-600" : "bg-gray-700"
                        }`}
                >
                    Monthly Report
                </button>

                <button
                    onClick={() => setActiveTab("review")}
                    className={`px-4 py-2 rounded text-sm ${activeTab === "review" ? "bg-blue-600" : "bg-gray-700"
                        }`}
                >
                    Deviation Review
                </button>

                <button
                    onClick={() => setActiveTab("roster")}
                    className={`px-4 py-2 rounded text-sm ${activeTab === "roster" ? "bg-blue-600" : "bg-gray-700"
                        }`}
                >
                    Roster Management
                </button>
            </div>

            {activeTab === "report" && (
                <>
                    {/* Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h1 className="text-xl font-bold">Attendance Management</h1>
                            <p className="text-sm text-gray-400">
                                Monthly attendance overview
                            </p>
                        </div>

                        <div className="flex items-center gap-2">
                            <label className="text-sm text-gray-300">Month</label>
                            <input
                                type="month"
                                value={month}
                                onChange={(e) => setMonth(e.target.value)}
                                className="bg-gray-800 border border-gray-700 rounded px-3 py-2 text-sm"
                            />
                        </div>
                    </div>

                    {/* Loading and error */}
                    {loading && (
                        <p className="text-sm text-gray-400">Loading attendance report...</p>
                    )}

                    {error && (
                        <div className="bg-red-900/30 border border-red-700 text-red-300 rounded p-3 text-sm">
                            {error}
                        </div>
                    )}

                    {report && !loading && (
                        <>
                            {/* Summary cards */}
                            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                                {summaryCards.map((card) => (
                                    <div
                                        key={card.label}
                                        className="bg-gray-800 border border-gray-700 rounded-lg p-4"
                                    >
                                        <p className="text-xs text-gray-400">{card.label}</p>
                                        <p className="text-2xl font-bold mt-2">{card.value}</p>
                                    </div>
                                ))}
                            </div>

                            {/* Attendance percentage and deviation summary */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                <div className="bg-gray-800 rounded-lg border border-gray-700 p-4">
                                    <p className="text-sm text-gray-400">Overall Attendance</p>
                                    <p className="text-3xl font-bold mt-2">
                                        {totals.attendance_percentage ?? 0}%
                                    </p>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Present days / scheduled days
                                    </p>
                                </div>

                                <div className="bg-gray-800 rounded-lg border border-gray-700 p-4">
                                    <p className="text-sm text-gray-400">Total Deviations</p>
                                    <p className="text-3xl font-bold mt-2">
                                        {totals.deviation_count ?? 0}
                                    </p>
                                </div>

                                <div className="bg-gray-800 rounded-lg border border-gray-700 p-4">
                                    <p className="text-sm text-gray-400">Reviewed Deviations</p>
                                    <p className="text-3xl font-bold mt-2">
                                        {totals.reviewed_deviations ?? 0}
                                    </p>
                                </div>
                            </div>

                            {/* Employee-wise summary */}
                            <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                                <h2 className="font-semibold mb-3">
                                    Employee-wise Monthly Summary
                                </h2>

                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm text-left">
                                        <thead className="bg-gray-700 text-gray-300">
                                            <tr>
                                                <th className="p-3">User ID</th>
                                                <th className="p-3">Role</th>
                                                <th className="p-3">Scheduled</th>
                                                <th className="p-3">Present</th>
                                                <th className="p-3">Absent</th>
                                                <th className="p-3">Incomplete</th>
                                                <th className="p-3">Review Required</th>
                                                <th className="p-3">Attendance %</th>
                                            </tr>
                                        </thead>

                                        <tbody>
                                            {report.summaries?.map((item) => (
                                                <tr
                                                    key={item.user_ref}
                                                    className="border-b border-gray-700 hover:bg-gray-700/40"
                                                >
                                                    <td className="p-3 font-medium">{item.userId}</td>
                                                    <td className="p-3">{item.role}</td>
                                                    <td className="p-3">{item.scheduled_days}</td>
                                                    <td className="p-3">{item.present_days}</td>
                                                    <td className="p-3">{item.absent_days}</td>
                                                    <td className="p-3">{item.incomplete_days}</td>
                                                    <td className="p-3">{item.review_required_days}</td>
                                                    <td className="p-3 font-semibold">
                                                        {item.attendance_percentage}%
                                                    </td>
                                                </tr>
                                            ))}

                                            {(!report.summaries || report.summaries.length === 0) && (
                                                <tr>
                                                    <td colSpan="8" className="p-5 text-center text-gray-400">
                                                        No users found.
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            {/* Daily attendance records */}
                            <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                                <h2 className="font-semibold mb-3">
                                    Detailed Attendance Records
                                </h2>

                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm text-left">
                                        <thead className="bg-gray-700 text-gray-300">
                                            <tr>
                                                <th className="p-3">Date</th>
                                                <th className="p-3">User ID</th>
                                                <th className="p-3">Role</th>
                                                <th className="p-3">Shift</th>
                                                <th className="p-3">Check-in</th>
                                                <th className="p-3">Check-out</th>
                                                <th className="p-3">Status</th>
                                                <th className="p-3">Deviation</th>
                                                <th className="p-3">Review</th>
                                            </tr>
                                        </thead>

                                        <tbody>
                                            {report.records?.map((item, index) => (
                                                <tr
                                                    key={`${item.user_ref}_${item.attendance_date}_${index}`}
                                                    className="border-b border-gray-700"
                                                >
                                                    <td className="p-3">{item.attendance_date}</td>
                                                    <td className="p-3">{item.userId}</td>
                                                    <td className="p-3">{item.role}</td>
                                                    <td className="p-3">
                                                        {item.planned_shift || "Unplanned"}
                                                    </td>
                                                    <td className="p-3">
                                                        {item.check_in
                                                            ? new Date(item.check_in).toLocaleTimeString("en-IN", {
                                                                hour: "2-digit",
                                                                minute: "2-digit",
                                                            })
                                                            : "—"}
                                                    </td>
                                                    <td className="p-3">
                                                        {item.check_out
                                                            ? new Date(item.check_out).toLocaleTimeString("en-IN", {
                                                                hour: "2-digit",
                                                                minute: "2-digit",
                                                            })
                                                            : "—"}
                                                    </td>
                                                    <td className="p-3">{item.attendance_status}</td>
                                                    <td className="p-3">
                                                        {item.roster_deviation
                                                            ? item.deviation_reason || "Yes"
                                                            : "—"}
                                                    </td>
                                                    <td className="p-3">{item.review_status || "—"}</td>
                                                </tr>
                                            ))}

                                            {(!report.records || report.records.length === 0) && (
                                                <tr>
                                                    <td colSpan="9" className="p-5 text-center text-gray-400">
                                                        No attendance records for this month.
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </>
                    )}
                </>
            )}
            {activeTab === "review" && <DeviationReview />}
            {activeTab === "roster" && <RosterManagement />}
        </div>
    );
}

export default AdminAttendance;
