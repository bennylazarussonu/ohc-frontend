
import { useEffect, useState } from "react";
import { Html5QrcodeScanner } from "html5-qrcode";
import api from "../../api/axios";

function MyAttendance() {
    const [attendance, setAttendance] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [scannerOpen, setScannerOpen] = useState(false);
    const [scannedToken, setScannedToken] = useState("");

    const fetchAttendance = async () => {
        try {
            setLoading(true);
            setError("");

            const res = await api.get("/api/attendance/me");
            setAttendance(res.data);
        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Failed to fetch attendance."
            );
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchAttendance();
    }, []);

    useEffect(() => {
        if (!scannerOpen) return;

        const scanner = new Html5QrcodeScanner(
            "attendance-qr-reader",
            {
                fps: 10,
                qrbox: { width: 250, height: 250 },
            },
            false
        );

        scanner.render(
            (decodedText) => {
                setScannedToken(decodedText);
                setScannerOpen(false);
                scanner.clear().catch(console.error);
            },
            () => { }
        );

        return () => {
            scanner.clear().catch(() => { });
        };
    }, [scannerOpen]);

    const formatTime = (value) => {
        if (!value) return "—";

        return new Date(value).toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
        });
    };

    if (loading) {
        return (
            <div className="p-6 text-gray-400">
                Loading attendance...
            </div>
        );
    }

    return (
        <div className="w-full space-y-5">
            <div>
                <h2 className="text-xl font-semibold text-white">
                    My Attendance
                </h2>
                <p className="text-sm text-gray-400 mt-1">
                    View your daily attendance details.
                </p>
            </div>

            <div className="bg-gray-800 rounded-lg p-5 space-y-4">
                <h3 className="text-white font-semibold">
                    Attendance QR Scanner
                </h3>

                {!scannerOpen && (
                    <button
                        type="button"
                        onClick={() => {
                            setScannedToken("");
                            setScannerOpen(true);
                        }}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded"
                    >
                        Open QR Scanner
                    </button>
                )}

                {scannerOpen && (
                    <div>
                        <div id="attendance-qr-reader" />

                        <button
                            type="button"
                            onClick={() => setScannerOpen(false)}
                            className="mt-3 bg-gray-700 text-white px-4 py-2 rounded"
                        >
                            Close Scanner
                        </button>
                    </div>
                )}

                {scannedToken && (
                    <p className="text-green-400 break-all">
                        QR code scanned successfully.
                    </p>
                )}
            </div>

            {error && (
                <div className="bg-red-900/30 border border-red-700 text-red-300 rounded p-3">
                    {error}
                </div>
            )}

            {attendance ? (
                <div className="bg-gray-800 rounded-lg p-5 space-y-4">
                    <div>
                        <p className="text-sm text-gray-400">
                            Attendance Date
                        </p>
                        <p className="text-white font-semibold">
                            {attendance.attendance_date || "—"}
                        </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <p className="text-sm text-gray-400">
                                Planned Shift
                            </p>
                            <p className="text-white">
                                {attendance.planned_shift || "No planned shift"}
                            </p>
                        </div>

                        <div>
                            <p className="text-sm text-gray-400">
                                Attendance Status
                            </p>
                            <p className="text-white font-semibold">
                                {attendance.status || "—"}
                            </p>
                        </div>

                        <div>
                            <p className="text-sm text-gray-400">
                                Check-in
                            </p>
                            <p className="text-white">
                                {formatTime(attendance.check_in)}
                            </p>
                        </div>

                        <div>
                            <p className="text-sm text-gray-400">
                                Check-out
                            </p>
                            <p className="text-white">
                                {formatTime(attendance.check_out)}
                            </p>
                        </div>
                    </div>

                    {attendance.roster_deviation && (
                        <div className="bg-yellow-900/30 border border-yellow-700 rounded p-3">
                            <p className="text-yellow-300 font-semibold">
                                Attendance Deviation
                            </p>
                            <p className="text-yellow-200 text-sm mt-1">
                                {attendance.deviation_reason || "Requires admin review"}
                            </p>
                        </div>
                    )}

                    <button
                        onClick={fetchAttendance}
                        className="bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded"
                    >
                        Refresh
                    </button>
                </div>
            ) : (
                <div className="bg-gray-800 rounded-lg p-6 text-center">
                    <p className="text-gray-300">
                        No attendance record found for today.
                    </p>
                    <p className="text-sm text-gray-500 mt-2">
                        Your attendance will appear here after check-in.
                    </p>
                </div>
            )}
        </div>
    );
}

export default MyAttendance;
