
import { useEffect, useState } from "react";
import api from "../../api/axios";

function DeviationReview() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState({});
  const [savingId, setSavingId] = useState(null);

  const fetchRecords = async () => {
    try {
      setLoading(true);
      setError("");

      const res = await api.get("/api/attendance/admin/review");
      setRecords(res.data.records || []);
    } catch (err) {
      console.error(err);
      setError(
        err.response?.data?.message || "Failed to load pending reviews"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRecords();
  }, []);

  const markReviewed = async (id) => {
    try {
      setSavingId(id);

      await api.patch(`/api/attendance/admin/review/${id}`, {
        admin_review_note: notes[id] || "",
      });

      setRecords((prev) => prev.filter((record) => record._id !== id));

      setNotes((prev) => {
        const updated = { ...prev };
        delete updated[id];
        return updated;
      });
    } catch (err) {
      console.error(err);
      alert(
        err.response?.data?.message || "Failed to update review"
      );
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold">Deviation Review</h2>
          <p className="text-sm text-gray-400">
            Review attendance records flagged for deviations.
          </p>
        </div>

        <button
          onClick={fetchRecords}
          disabled={loading}
          className="bg-gray-700 hover:bg-gray-600 px-3 py-2 rounded text-sm"
        >
          Refresh
        </button>
      </div>

      {loading && (
        <p className="text-gray-400 text-sm">Loading records...</p>
      )}

      {error && (
        <p className="text-red-400 text-sm">{error}</p>
      )}

      {!loading && records.length === 0 && !error && (
        <div className="bg-gray-800 rounded-lg p-6 text-center text-gray-400">
          No pending attendance deviations.
        </div>
      )}

      <div className="space-y-3">
        {records.map((record) => (
          <div
            key={record._id}
            className="bg-gray-800 border border-gray-700 rounded-lg p-4 space-y-3"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <h3 className="font-semibold">
                  {record.user_ref?.userId || "Unknown User"}
                </h3>
                <p className="text-xs text-gray-400">
                  {record.user_ref?.role} · {record.attendance_date}
                </p>
              </div>

              <span className="text-xs bg-yellow-900/50 text-yellow-300 px-3 py-1 rounded h-fit">
                {record.status}
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
              <div>
                <p className="text-gray-400 text-xs">Planned Shift</p>
                <p>{record.planned_shift || "No roster"}</p>
              </div>

              <div>
                <p className="text-gray-400 text-xs">Check-in</p>
                <p>
                  {record.check_in
                    ? new Date(record.check_in).toLocaleString("en-IN")
                    : "—"}
                </p>
              </div>

              <div>
                <p className="text-gray-400 text-xs">Deviation Reason</p>
                <p>{record.deviation_reason || "Not specified"}</p>
              </div>
            </div>

            <div>
              <label className="text-xs text-gray-400">
                Admin Review Note
              </label>

              <textarea
                rows="2"
                value={notes[record._id] || ""}
                onChange={(e) =>
                  setNotes((prev) => ({
                    ...prev,
                    [record._id]: e.target.value,
                  }))
                }
                placeholder="Enter review observations..."
                className="w-full mt-1 p-2 rounded bg-gray-900 border border-gray-700 text-sm"
              />
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => markReviewed(record._id)}
                disabled={savingId === record._id}
                className="bg-green-600 hover:bg-green-700 disabled:opacity-50 px-4 py-2 rounded text-sm"
              >
                {savingId === record._id
                  ? "Saving..."
                  : "Mark as Reviewed"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default DeviationReview;
