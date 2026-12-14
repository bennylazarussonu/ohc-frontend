import { FaUsers, FaPills, FaBell, FaNotesMedical, FaFile, FaUserDoctor, FaUser, FaRightFromBracket, FaUserNurse, FaUserShield, FaIdCard, FaIdBadge, FaIdCardClip, FaDashcube, FaHouseMedical, FaUserTag, FaMosquito, FaKitMedical, FaSuitcaseMedical, FaTriangleExclamation, FaClipboardCheck } from "react-icons/fa6";
import { useAuth } from "../context/AuthContext";
import { useState, useEffect } from "react";
import api from "../api/axios";

function Navbar({ border, active, onChange }) {
  const { user, logout } = useAuth();
  const [activeCount, setActiveCount] = useState(0);

  useEffect(() => {
    const fetchCount = async () => {
      try {
        const res = await api.get("/api/notifications/active/count");
        setActiveCount(res.data.count);
      } catch (err) {
        console.error(err);
      }
    };

    fetchCount();
  }, []);


  const menus = [
    { key: "profile", label: "Profile", icon: <FaUser /> },
    { key: "notifications", label: "Notifications", icon: <FaBell /> },
    { key: "alerts", label: "Expiry Alerts", icon: <FaTriangleExclamation /> },
    { key: "dashboard", label: "Dashboard", icon: <FaDashcube /> },
    { key: "attendance", label: user.role === "ADMIN" ? "Attendance" : "My Attendance", icon: <FaClipboardCheck /> },
    { key: "workers", label: "Workers", icon: <FaUsers /> },
    { key: "medicines", label: "Medicines", icon: <FaPills /> },
    { key: "fcacc", label: "FCACC", icon: <FaUserTag /> },
    { key: "malaria", label: "Malaria Test", icon: <FaMosquito/>},
    { key: "pre-emp", label: "Pre-Employment", icon: <FaUserShield /> },
    { key: "id-renew", label: "ID Renewal", icon: <FaIdCard /> },
    { key: "opd", label: "OPD & Prescription", icon: <FaNotesMedical /> },
    { key: "dispensary", label: "Dispensary", icon: <FaHouseMedical /> },
    { key: "fab", label: "FAB", icon: <FaSuitcaseMedical/> },
    // { key: "reports", label: "Reports", icon: <FaFile /> },
    { key: "doctors", label: "Doctors", icon: <FaUserDoctor /> },
    { key: "staff", label: "Staff", icon: <FaUserNurse /> },
    // { key: "opening-stock", label: "STK", icon: "" }
  ];

  // const renderMenus = () => {
  //   if (user.role === "ADMIN") return menus;
  //   if (user.role === "DOCTOR") return menus.slice(0, 13);
  //   if (user.role === "EMPLOYEE") return menus.slice(0, 13);
  //   return [];
  // };
  const renderMenus = () => {
    if (user.role === "ADMIN") return menus;

    if (user.role === "DOCTOR" || user.role === "EMPLOYEE") {
      return menus.filter(menu =>
        [
          "profile",
          "notifications",
          "alerts",
          "dashboard",
          "attendance",
          "workers",
          "medicines",
          "fcacc",
          "malaria",
          "pre-emp",
          "id-renew",
          "opd",
          "dispensary",
          "fab",
        ].includes(menu.key)
      );
    }

    return [];
  };

  return (
    <div className="w-1/5 flex flex-col h-screen bg-gray-800 border border-gray-700">
      <div className="w-full p-3 flex items-center justify-center border-b border-gray-700">
        <h2 className="text-lg text-white font-bold">OHC BKC</h2>
      </div>

      <div className="flex flex-col items-center justify-center overflow-scroll no-scrollbar p-2 w-full">

        {/* LEFT: Navigation */}
        <div className="w-full items-center overflow-y-scroll no-scrollbar border-b border-gray-700 gap-3">
          {renderMenus().map(menu => (
            <button
              key={menu.key}
              onClick={() => onChange(menu.key)}
              className={`flex items-center gap-2 w-full px-3 py-2 my-1 text-xs rounded
                ${active === menu.key
                  ? "bg-blue-600 text-white"
                  : "text-gray-300 hover:bg-gray-700 hover:text-white"
                }
                ${border === menu.key ? "h-10 border-gray-500" : ""}
              `}
            >
              <div className="relative">
                {menu.icon}

                {menu.key === "notifications" && activeCount > 0 && (
                  <span className="absolute -top-2 -right-[10px] bg-red-600 font-bold text-white text-[7px] px-1.5 rounded-full">
                    {activeCount}
                  </span>
                )}
              </div>

              {menu.label}
            </button>
          ))}
        </div>

        {/* RIGHT: User + Logout */}
        <div className="flex items-center gap-3 mt-3">
          <span className="text-gray-300 text-xs">
            {user.userId} ({user.role})
          </span>

          <button
            onClick={logout}
            className="flex items-center gap-2 px-3 py-1.5 rounded
              bg-red-600 hover:bg-red-700 text-white text-sm"
          >
            <FaRightFromBracket />
            Logout
          </button>
        </div>

      </div>
    </div>
  );
}

export default Navbar;
