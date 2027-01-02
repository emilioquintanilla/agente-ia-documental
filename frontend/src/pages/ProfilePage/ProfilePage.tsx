import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import { useUiPreferences } from "@/app/providers/UiPreferencesProvider.tsx";
import type { PageProps } from "@/app/router/useAppRouter.ts";
import { usePrivateAvatar } from "@/features/profile/hooks/usePrivateAvatar.ts";
import { useProfile } from "@/features/profile/hooks/useProfile.ts";
import { toError } from "@/shared/lib/errors.ts";
import { SettingsCenterLayout } from "@/widgets/SettingsCenterLayout/SettingsCenterLayout.tsx";
import {
  AlertCircle,
  Briefcase,
  Building,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Save,
  UploadCloud,
  User,
} from "@/shared/components/Icon";
import type { ChangeEvent, FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import "./ProfilePage.css";

export function ProfilePage(props: PageProps) {
  const { profileSessionKey } = useAuthContext();
  return <ProfileEditor key={profileSessionKey || "signed-out"} {...props} />;
}

function ProfileEditor({ onNavigate }: PageProps) {
  const {
    currentUser,
    profileClient,
    setProfile: setGlobalProfile,
  } = useAuthContext();
  const capabilities = useUiCapabilities();
  const { branding } = useUiPreferences();
  const identityDisplayName = useRef(currentUser?.displayName || "");
  const avatarInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const [copiedTenant, setCopiedTenant] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [location, setLocation] = useState("");
  const [position, setPosition] = useState("");
  const [department, setDepartment] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState("es");
  const [bio, setBio] = useState("");

  const {
    profile,
    formProfile,
    uploadAvatar,
    removeAvatar,
    isLoading,
    error,
    isSaving,
    saveSuccess,
    save,
    clearSuccess,
    isConflict,
    reload,
  } = useProfile(profileClient, (updatedData) => {
    setGlobalProfile(updatedData);
  });

  const avatar = usePrivateAvatar(profileClient, profile?.profile_picture_url);

  useEffect(() => {
    if (formProfile) {
      const nextProfile = formProfile;
      setEmail(nextProfile.email ?? "");
      setPhoneNumber(nextProfile.phone_number || "");

      const extra = nextProfile.additional_info || {};
      const textField = (name: string, fallback = "") =>
        typeof extra[name] === "string" ? extra[name] : fallback;
      setFullName(textField("full_name", identityDisplayName.current));
      setLocation(textField("location"));
      setPosition(textField("position"));
      setDepartment(textField("department"));
      setPreferredLanguage(textField("preferred_language", "es"));
      setBio(textField("bio"));
    }
  }, [formProfile]);

  const initials = (
    fullName ||
    currentUser?.displayName ||
    currentUser?.username ||
    "U"
  )
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadError, setUploadError] = useState("");

  const activeTenant = currentUser?.tenantMemberships?.find(
    (membership) => membership.tenant_id === currentUser.activeTenantId,
  );
  const activeTenantName =
    branding.workspaceName.trim() ||
    activeTenant?.tenant_name ||
    "Espacio principal";
  const activeTenantId = currentUser?.activeTenantId || "";

  async function handleCopyTenantId() {
    if (!activeTenantId || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(activeTenantId);
      setCopiedTenant(true);
      window.setTimeout(() => {
        if (mounted.current) setCopiedTenant(false);
      }, 2000);
    } catch {
      // Ignore clipboard permission errors safely.
    }
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setUploadError("Por favor selecciona un archivo de imagen válido.");
      return;
    }

    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      setUploadError("La imagen supera el límite de 5 MiB.");
      return;
    }

    try {
      setUploadingFile(true);
      setUploadError("");
      clearSuccess();

      await uploadAvatar(file);
    } catch (caughtError) {
      const err = toError(caughtError);
      if (mounted.current)
        setUploadError(err.message || "Error al subir la imagen.");
    } finally {
      if (mounted.current) setUploadingFile(false);
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    clearSuccess();

    const payload = {
      email,
      phone_number: phoneNumber,
      additional_info: {
        ...profile?.additional_info,
        full_name: fullName,
        location,
        position,
        department,
        preferred_language: preferredLanguage,
        bio,
      },
    };

    await save(payload);
  }

  function handleCancel() {
    const info = profile?.additional_info || {};
    const readText = (key: string) =>
      typeof info[key] === "string" ? (info[key] as string) : "";
    setEmail(profile?.email || currentUser?.email || "");
    setPhoneNumber(profile?.phone_number || "");
    setFullName(readText("full_name") || currentUser?.displayName || "");
    setLocation(readText("location"));
    setPosition(readText("position"));
    setDepartment(readText("department"));
    setPreferredLanguage("es");
    setBio(readText("bio"));
    setUploadError("");
    clearSuccess();
  }

  return (
    <SettingsCenterLayout
      activeSection="profile"
      title="Perfil institucional"
      subtitle="Administra tu información de contacto, foto de perfil y datos visibles dentro de tu organización."
      onNavigate={onNavigate}
    >
      <section className="settings-card" aria-label="Identidad en el espacio">
        <div className="settings-kv-list">
          <div className="settings-kv-item">
            <span>Espacio activo</span>
            <strong>{activeTenantName}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Rol efectivo</span>
            <strong>{capabilities.effectiveRoleLabel}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Área / Departamento</span>
            <strong>
              {activeTenant?.area_name || department || "Sin área asignada"}
            </strong>
          </div>
          {activeTenantId && capabilities.canAdmin && (
            <div className="settings-kv-item">
              <span>ID del espacio</span>
              <div className="settings-copy-row">
                <strong title={activeTenantId}>
                  {activeTenantId.slice(0, 14)}…
                </strong>
                <button
                  type="button"
                  className="settings-copy-btn"
                  onClick={() => void handleCopyTenantId()}
                  aria-label="Copiar identificador del espacio"
                >
                  {copiedTenant ? (
                    <>
                      <Check size={12} aria-hidden="true" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} aria-hidden="true" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {isLoading || !profile ? (
        <div className="profile-loader-box">
          {isLoading && <Loader2 className="animate-spin" size={32} />}
          <p role={error ? "alert" : undefined}>
            {error || "Cargando información del perfil..."}
          </p>
          {error && (
            <button type="button" onClick={reload} disabled={!profileClient}>
              Volver a cargar perfil
            </button>
          )}
        </div>
      ) : (
        <div className="profile-card">
          <div className="profile-card-header">
            <h2>Datos personales</h2>
            <p>
              Actualiza la información visible y de contacto de tu perfil
              institucional.
            </p>
          </div>

          {error && (
            <div className="alert-message alert-error" role="alert">
              <AlertCircle size={18} />
              <span>{error}</span>
              {isConflict && (
                <button type="button" onClick={reload} disabled={isSaving}>
                  Descartar cambios y recargar perfil
                </button>
              )}
            </div>
          )}

          {saveSuccess && (
            <div className="alert-message alert-success" role="status">
              <CheckCircle2 size={18} />
              <span>¡Perfil actualizado correctamente!</span>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="profile-form"
            aria-busy={isSaving}
          >
            <div className="avatar-upload-block">
              <div className="avatar-preview-outer">
                {avatar.src ? (
                  <img
                    src={avatar.src}
                    alt="Foto de perfil"
                    className="avatar-preview-img"
                    onError={avatar.onError}
                  />
                ) : (
                  <span className="avatar-fallback-initials">{initials}</span>
                )}
              </div>
              <div className="avatar-upload-actions">
                <h3>Foto de perfil</h3>
                <p>
                  JPG, PNG o WebP sin animación; hasta 5 MiB. La foto se guarda
                  al subirla y solo se muestra en tu sesión.
                </p>
                <div className="avatar-upload-buttons">
                  <button
                    type="button"
                    className="btn-file-upload"
                    disabled={uploadingFile || isSaving}
                    onClick={() => avatarInput.current?.click()}
                  >
                    {uploadingFile ? (
                      <>
                        <Loader2 className="animate-spin" size={14} />
                        Subiendo...
                      </>
                    ) : (
                      <>
                        <UploadCloud size={14} />
                        Subir nueva imagen
                      </>
                    )}
                  </button>
                  <input
                    ref={avatarInput}
                    aria-label="Seleccionar foto de perfil"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    style={{ display: "none" }}
                    disabled={uploadingFile || isSaving}
                    onChange={handleFileUpload}
                  />
                  <button
                    type="button"
                    className="btn-flat-secondary"
                    onClick={removeAvatar}
                    disabled={
                      isSaving || uploadingFile || !profile?.profile_picture_url
                    }
                  >
                    Quitar foto
                  </button>
                  {(uploadError || avatar.error) && (
                    <span role="alert" className="upload-error-msg">
                      {uploadError || avatar.error}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="profile-form-grid">
              <div className="profile-form-group">
                <label htmlFor="fullName">Nombre Completo</label>
                <div className="input-with-icon">
                  <User size={16} className="input-icon" />
                  <input
                    id="fullName"
                    maxLength={120}
                    type="text"
                    className="profile-input"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      clearSuccess();
                    }}
                    placeholder="Ingresa tu nombre completo"
                    disabled={isSaving}
                    required
                  />
                </div>
              </div>

              <div className="profile-form-group">
                <label htmlFor="email">Correo de contacto</label>
                <div className="input-with-icon">
                  <Mail size={16} className="input-icon" />
                  <input
                    id="email"
                    maxLength={254}
                    type="email"
                    className="profile-input"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearSuccess();
                    }}
                    disabled={isSaving}
                    aria-describedby="contact-email-help"
                  />
                </div>
                <p id="contact-email-help">
                  No cambia tu usuario ni el correo de identidad:{" "}
                  {currentUser?.email || "sin correo de identidad"}.
                </p>
              </div>

              <div className="profile-form-grid-2col">
                <div className="profile-form-group">
                  <label htmlFor="phone">Número de teléfono</label>
                  <div className="input-with-icon">
                    <Phone size={16} className="input-icon" />
                    <input
                      id="phone"
                      maxLength={32}
                      type="text"
                      className="profile-input"
                      value={phoneNumber}
                      onChange={(e) => {
                        setPhoneNumber(e.target.value);
                        clearSuccess();
                      }}
                      placeholder="Ej: +1 555 010 2030"
                      disabled={isSaving}
                    />
                  </div>
                </div>

                <div className="profile-form-group">
                  <label htmlFor="location">Ubicación / Oficina</label>
                  <div className="input-with-icon">
                    <MapPin size={16} className="input-icon" />
                    <input
                      id="location"
                      maxLength={120}
                      type="text"
                      className="profile-input"
                      value={location}
                      onChange={(e) => {
                        setLocation(e.target.value);
                        clearSuccess();
                      }}
                      placeholder="Ciudad, País o Sucursal"
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </div>

              <div className="profile-form-grid-2col">
                <div className="profile-form-group">
                  <label htmlFor="position">Cargo / Puesto</label>
                  <div className="input-with-icon">
                    <Briefcase size={16} className="input-icon" />
                    <input
                      id="position"
                      maxLength={120}
                      type="text"
                      className="profile-input"
                      value={position}
                      onChange={(e) => {
                        setPosition(e.target.value);
                        clearSuccess();
                      }}
                      placeholder="Ej: Especialista de Operaciones"
                      disabled={isSaving}
                    />
                  </div>
                </div>

                <div className="profile-form-group">
                  <label htmlFor="department">Departamento / Área</label>
                  <div className="input-with-icon">
                    <Building size={16} className="input-icon" />
                    <input
                      id="department"
                      maxLength={120}
                      type="text"
                      className="profile-input"
                      value={department}
                      onChange={(e) => {
                        setDepartment(e.target.value);
                        clearSuccess();
                      }}
                      placeholder="Ej: Legal, Operaciones"
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </div>

              <div className="profile-form-group">
                <label htmlFor="language">Idioma preferido</label>
                <div className="input-with-icon">
                  <Globe size={16} className="input-icon" />
                  <select
                    id="language"
                    className="profile-input"
                    value={preferredLanguage}
                    onChange={(e) => {
                      setPreferredLanguage(e.target.value);
                      clearSuccess();
                    }}
                    disabled={isSaving}
                    style={{ paddingRight: "24px" }}
                  >
                    <option value="es">Español (ES)</option>
                  </select>
                </div>
              </div>

              <div className="profile-form-group">
                <label htmlFor="bio">Biografía / Acerca de mí</label>
                <textarea
                  id="bio"
                  maxLength={2000}
                  className="profile-textarea"
                  value={bio}
                  onChange={(e) => {
                    setBio(e.target.value);
                    clearSuccess();
                  }}
                  placeholder="Escribe brevemente tu área de trabajo o notas del perfil..."
                  disabled={isSaving}
                />
              </div>
            </div>

            <div className="profile-form-actions">
              <button
                type="button"
                className="btn-flat-secondary"
                onClick={handleCancel}
                disabled={isSaving}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="btn-flat-primary"
                disabled={isSaving}
              >
                {isSaving ? (
                  <>
                    <Loader2 className="animate-spin" size={15} />
                    Guardando...
                  </>
                ) : (
                  <>
                    <Save size={15} />
                    Guardar cambios
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </SettingsCenterLayout>
  );
}
