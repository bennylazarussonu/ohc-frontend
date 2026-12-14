
import { useEffect, useState } from "react";
import api from "../../api/axios";

function RosterManagement() {
    const [users, setUsers] = useState([]);
    const [rosters, setRosters] = useState([]);
    const [date, setDate] = useState(
        new Date().toLocaleDateString("en-CA")
    );
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [selectedUser, setSelectedUser] = useState("");
    const [shiftName, setShiftName] = useState("General Shift");
    const [startTime, setStartTime] = useState("09:00");
    const [endTime, setEndTime] = useState("18:00");
    const [notes, setNotes] = useState("");
    const [saving, setSaving] = useState(false);
    const [success, setSuccess] = useState("");
    const [editingId, setEditingId] = useState(null);
    const [editShiftName, setEditShiftName] = useState("");
    const [editStartTime, setEditStartTime] = useState("09:00");
    const [editEndTime, setEditEndTime] = useState("18:00");
    const [editNotes, setEditNotes] = useState("");

    const fetchUsers = async () => {
        try {
            const res = await api.get("/api/users");

            setUsers(
                res.data.filter(
                    (user) =>
                        user.active &&
                        ["DOCTOR", "EMPLOYEE"].includes(user.role)
                )
            );
        } catch (err) {
            setError("Failed to fetch users.");
        }
    };

    const fetchRosters = async () => {
        try {
            setLoading(true);
            setError("");

            const res = await api.get("/api/attendance/roster", {
                params: { date },
            });

            setRosters(res.data);
        } catch (err) {
            setError(
                err.response?.data?.message || "Failed to fetch rosters."
            );
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchUsers();
    }, []);

    useEffect(() => {
        fetchRosters();
    }, [date]);

    const handleCreateRoster = async (e) => {
        e.preventDefault();

        if (!selectedUser || !shiftName || !startTime || !endTime) {
            setError("Please fill in all required fields.");
            return;
        }

        try {
            setSaving(true);
            setError("");
            setSuccess("");

            await api.post("/api/attendance/roster", {
                user_ref: selectedUser,
                attendance_date: date,
                shift_name: shiftName,
                planned_start_time: startTime,
                planned_end_time: endTime,
                notes,
            });

            setSuccess("Roster created successfully.");
            setSelectedUser("");
            setNotes("");

            await fetchRosters();
        } catch (err) {
            setError(
                err.response?.data?.message || "Failed to create roster."
            );
        } finally {
            setSaving(false);
        }
    };

    const handleEditClick = (roster) => {
        setEditingId(roster._id);
        setEditShiftName(roster.shift_name);
        setEditStartTime(roster.planned_start_time);
        setEditEndTime(roster.planned_end_time);
        setEditNotes(roster.notes || "");
        setError("");
        setSuccess("");
    };

    const handleSaveEdit = async (e) => {
        e.preventDefault();

        if (!editShiftName || !editStartTime || !editEndTime) {
            setError("Please fill in all required fields.");
            return;
        }

        try {
            setSaving(true);
            setError("");
            setSuccess("");

            await api.put(`/api/attendance/roster/${editingId}`, {
                shift_name: editShiftName,
                planned_start_time: editStartTime,
                planned_end_time: editEndTime,
                notes: editNotes,
            });

            setSuccess("Roster updated successfully.");
            setEditingId(null);

            await fetchRosters();
        } catch (err) {
            setError(
                err.response?.data?.message || "Failed to update roster."
            );
        } finally {
            setSaving(false);
        }
    };

    const handleCancelRoster = async (rosterId) => {
        const confirmed = window.confirm(
            "Are you sure you want to cancel this roster?"
        );

        if (!confirmed) return;

        try {
            setSaving(true);
            setError("");
            setSuccess("");

            await api.put(`/api/attendance/roster/${rosterId}`, {
                status: "CANCELLED",
            });

            setSuccess("Roster cancelled successfully.");

            if (editingId === rosterId) {
                setEditingId(null);
            }

            await fetchRosters();
        } catch (err) {
            setError(
                err.response?.data?.message || "Failed to cancel roster."
            );
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="w-full space-y-5">
            <h2 className="text-xl font-semibold text-white">
                Roster Management
            </h2>

            <div className="bg-gray-800 rounded-lg p-5">
                <label className="block text-gray-300 mb-2">
                    Select Date
                </label>

                <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="bg-gray-700 text-white rounded px-3 py-2"
                />
            </div>

            <form
                onSubmit={handleCreateRoster}
                className="bg-gray-800 rounded-lg p-5 space-y-4"
            >
                <h3 className="text-white font-semibold">
                    Assign New Shift
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label className="block text-gray-300 mb-2">
                            Doctor / Employee
                        </label>

                        <select
                            value={selectedUser}
                            onChange={(e) => setSelectedUser(e.target.value)}
                            className="w-full bg-gray-700 text-white rounded px-3 py-2"
                            required
                        >
                            <option value="">Select User</option>
                            {users.map((user) => (
                                <option key={user._id} value={user._id}>
                                    {user.userId} ({user.role})
                                </option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label className="block text-gray-300 mb-2">
                            Shift Name
                        </label>

                        <input
                            type="text"
                            value={shiftName}
                            onChange={(e) => setShiftName(e.target.value)}
                            className="w-full bg-gray-700 text-white rounded px-3 py-2"
                            required
                        />
                    </div>

                    <div>
                        <label className="block text-gray-300 mb-2">
                            Start Time
                        </label>

                        <input
                            type="time"
                            value={startTime}
                            onChange={(e) => setStartTime(e.target.value)}
                            className="w-full bg-gray-700 text-white rounded px-3 py-2"
                            required
                        />
                    </div>

                    <div>
                        <label className="block text-gray-300 mb-2">
                            End Time
                        </label>

                        <input
                            type="time"
                            value={endTime}
                            onChange={(e) => setEndTime(e.target.value)}
                            className="w-full bg-gray-700 text-white rounded px-3 py-2"
                            required
                        />
                    </div>

                    <div className="md:col-span-2">
                        <label className="block text-gray-300 mb-2">
                            Notes (Optional)
                        </label>

                        <textarea
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            className="w-full bg-gray-700 text-white rounded px-3 py-2"
                            rows={2}
                        />
                    </div>
                </div>

                <button
                    type="submit"
                    disabled={saving || users.length === 0}
                    className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-2 rounded"
                >
                    {saving ? "Saving..." : "Assign Shift"}
                </button>

                {success && (
                    <p className="text-green-400">{success}</p>
                )}
            </form>

            {error && (
                <p className="text-red-400">{error}</p>
            )}

            {loading ? (
                <p className="text-gray-400">Loading rosters...</p>
            ) : (
                <div className="bg-gray-800 rounded-lg p-5">
                    <h3 className="text-white font-semibold mb-4">
                        Scheduled Users
                    </h3>
                    {editingId && (
                        <form
                            onSubmit={handleSaveEdit}
                            className="bg-gray-800 rounded-lg p-5 space-y-4"
                        >
                            <div className="flex justify-between items-center">
                                <h3 className="text-white font-semibold">
                                    Edit Roster
                                </h3>

                                <button
                                    type="button"
                                    onClick={() => setEditingId(null)}
                                    className="text-gray-400 hover:text-white"
                                >
                                    Cancel
                                </button>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-gray-300 mb-2">
                                        Shift Name
                                    </label>
                                    <input
                                        type="text"
                                        value={editShiftName}
                                        onChange={(e) => setEditShiftName(e.target.value)}
                                        className="w-full bg-gray-700 text-white rounded px-3 py-2"
                                        required
                                    />
                                </div>

                                <div>
                                    <label className="block text-gray-300 mb-2">
                                        Start Time
                                    </label>
                                    <input
                                        type="time"
                                        value={editStartTime}
                                        onChange={(e) => setEditStartTime(e.target.value)}
                                        className="w-full bg-gray-700 text-white rounded px-3 py-2"
                                        required
                                    />
                                </div>

                                <div>
                                    <label className="block text-gray-300 mb-2">
                                        End Time
                                    </label>
                                    <input
                                        type="time"
                                        value={editEndTime}
                                        onChange={(e) => setEditEndTime(e.target.value)}
                                        className="w-full bg-gray-700 text-white rounded px-3 py-2"
                                        required
                                    />
                                </div>

                                <div>
                                    <label className="block text-gray-300 mb-2">
                                        Notes
                                    </label>
                                    <textarea
                                        value={editNotes}
                                        onChange={(e) => setEditNotes(e.target.value)}
                                        className="w-full bg-gray-700 text-white rounded px-3 py-2"
                                        rows={2}
                                    />
                                </div>
                            </div>

                            <button
                                type="submit"
                                disabled={saving}
                                className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-2 rounded"
                            >
                                {saving ? "Saving..." : "Save Changes"}
                            </button>
                        </form>
                    )}

                    {rosters.length === 0 ? (
                        <p className="text-gray-400">
                            No rosters scheduled for this date.
                        </p>
                    ) : (
                        <div className="overflow-x-auto">

                            <table className="w-full text-sm text-left text-gray-300">
                                <thead className="text-gray-400 border-b border-gray-700">
                                    <tr>
                                        <th className="p-3">User</th>
                                        <th className="p-3">Role</th>
                                        <th className="p-3">Shift</th>
                                        <th className="p-3">Start</th>
                                        <th className="p-3">End</th>
                                        <th className="p-3">Status</th>
                                        <th className="p-3">Actions</th>
                                    </tr>
                                </thead>

                                <tbody>
                                    {rosters.map((roster) => (
                                        <tr
                                            key={roster._id}
                                            className="border-b border-gray-700"
                                        >
                                            <td className="p-3">
                                                {roster.user_ref?.userId || "Unknown"}
                                            </td>
                                            <td className="p-3">
                                                {roster.user_ref?.role || "-"}
                                            </td>
                                            <td className="p-3">
                                                {roster.shift_name}
                                            </td>
                                            <td className="p-3">
                                                {roster.planned_start_time}
                                            </td>
                                            <td className="p-3">
                                                {roster.planned_end_time}
                                            </td>
                                            <td className="p-3">
                                                {roster.status}
                                            </td>
                                            <td className="p-3">
                                                {roster.status === "PLANNED" && (
                                                    <div className="flex gap-3">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleEditClick(roster)}
                                                            className="text-blue-400 hover:text-blue-300"
                                                        >
                                                            Edit
                                                        </button>

                                                        <button
                                                            type="button"
                                                            onClick={() => handleCancelRoster(roster._id)}
                                                            disabled={saving}
                                                            className="text-red-400 hover:text-red-300 disabled:opacity-50"
                                                        >
                                                            Cancel
                                                        </button>
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            <p className="text-gray-500 text-sm">
                Eligible login users: {users.length}
            </p>
        </div>
    );
}

export default RosterManagement;
