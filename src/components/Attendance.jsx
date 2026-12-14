
import { useAuth } from "../context/AuthContext";
import AdminAttendance from "./attendance/AdminAttendance";
import MyAttendance from "./attendance/MyAttendance";

function Attendance() {
  const { user } = useAuth();

  if (user?.role === "ADMIN") {
    return <AdminAttendance />;
  }

  if (user?.role === "DOCTOR" || user?.role === "EMPLOYEE") {
    return <MyAttendance />;
  }

  return (
    <div className="w-full text-center text-gray-400 p-6">
      You do not have permission to access attendance.
    </div>
  );
}

export default Attendance;
