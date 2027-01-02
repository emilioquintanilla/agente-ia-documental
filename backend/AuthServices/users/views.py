from collections.abc import Mapping

from django.contrib.auth import authenticate
from django.contrib.auth.models import Group, Permission, User, update_last_login
from django.db import DatabaseError, transaction
from django.db.models import F, Q
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache

from rest_framework import viewsets, status, serializers
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.exceptions import Throttled
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.permissions import BasePermission, IsAuthenticated, AllowAny, IsAdminUser, SAFE_METHODS

from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenRefreshView

from drf_spectacular.utils import extend_schema, OpenApiResponse, inline_serializer
from .models import Tenant, TenantArea, TenantGroup, TenantMembership, TenantUserGroup
from .relation_conflicts import TenantRelationConflict, is_relation_conflict, relation_conflict_schema
from .login_protection import audit_auth_event, login_retry_after
from .serializers import (
    ChangePasswordSerializer,
    CurrentClaimsRefreshSerializer,
    GroupSerializer,
    MyTokenObtainPairSerializer,
    PermissionSerializer,
    TenantAreaSerializer,
    TenantGroupSerializer,
    TenantMembershipSerializer,
    TenantSerializer,
    TenantUserGroupSerializer,
    TenantUserManageSerializer,
    TenantUserProvisionSerializer,
    TenantUserResetPasswordSerializer,
    UserSerializer,
    UserProfileSerializer,
    serialize_user_profile,
)


class IsSuperAdmin(BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.is_superuser)


def user_active_memberships(user):
    return TenantMembership.objects.filter(user_id=str(user.id), status="ACTIVE", tenant__status="ACTIVE")


def tenant_admin_ids(user):
    return set(
        user_active_memberships(user)
        .filter(role="TENANT_ADMIN")
        .values_list("tenant_id", flat=True)
    )


class IsTenantAdminOrSuperAdmin(BasePermission):
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        return request.user.is_superuser or bool(tenant_admin_ids(request.user))


def user_can_manage_ai_settings(user, tenant_id=None) -> bool:
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    profile = serialize_user_profile(user)
    target_tenant = tenant_id or profile["active_tenant_id"]
    if not target_tenant:
        return False
    for membership in profile["tenant_memberships"]:
        if membership["tenant_id"] == target_tenant:
            return "manage_ai_settings" in membership["permissions"]
    return False


class CanManageAISettings(BasePermission):
    def has_permission(self, request, view):
        return user_can_manage_ai_settings(request.user)


class AuditedModelViewSet(viewsets.ModelViewSet):
    def handle_exception(self, exc):
        if is_relation_conflict(exc):
            exc = TenantRelationConflict()
        return super().handle_exception(exc)

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        if request.method not in SAFE_METHODS and 200 <= response.status_code < 300:
            audit_auth_event(
                "admin_write", actor_id=request.user.pk, resource=self.basename, action=self.action,
                status=response.status_code,
            )
        return response

# --- SECCIÓN: USUARIOS (CRUD) ---

@extend_schema(tags=['Usuarios'])
class UserViewSet(AuditedModelViewSet):
    """
    Reserva las mutaciones de identidad al superadministrador.
    Los administradores de empresa pueden consultar a sus miembros.
    """
    queryset = User.objects.all()
    serializer_class = UserSerializer
    permission_classes = [IsTenantAdminOrSuperAdmin]

    def get_permissions(self):
        if self.request.method not in SAFE_METHODS:
            return [IsSuperAdmin()]
        return super().get_permissions()

    def get_queryset(self):
        if self.request.user.is_superuser:
            queryset = User.objects.all().order_by("username")
            if self.action in {"update", "partial_update"}:
                return queryset.select_for_update()
            return queryset
        tenant_ids = tenant_admin_ids(self.request.user)
        user_ids = TenantMembership.objects.filter(tenant_id__in=tenant_ids).values_list("user_id", flat=True)
        return User.objects.filter(id__in=[int(user_id) for user_id in user_ids if str(user_id).isdigit()]).order_by("username")

    @extend_schema(summary="Listar usuarios", description="Obtiene la lista de todos los usuarios.")
    def list(self, request, *args, **kwargs): return super().list(request, *args, **kwargs)

    @extend_schema(summary="Crear usuario", description="Registra un nuevo usuario en el sistema.")
    def create(self, request, *args, **kwargs): return super().create(request, *args, **kwargs)

    @extend_schema(summary="Obtener usuario", description="Recupera los detalles de un usuario específico por ID.")
    def retrieve(self, request, *args, **kwargs): return super().retrieve(request, *args, **kwargs)

    @extend_schema(summary="Actualizar usuario", description="Actualización completa de un usuario.")
    @transaction.atomic
    def update(self, request, *args, **kwargs): return super().update(request, *args, **kwargs)

    @extend_schema(summary="Eliminar usuario", description="Borra permanentemente un usuario.")
    def destroy(self, request, *args, **kwargs): return super().destroy(request, *args, **kwargs)


@extend_schema(tags=['Grupos'])
class GroupViewSet(AuditedModelViewSet):
    """
    Gestiona grupos de Django y sus permisos.
    Las mutaciones requieren superadministrador.
    """
    queryset = Group.objects.all().order_by("name")
    serializer_class = GroupSerializer
    permission_classes = [IsAdminUser]

    def get_permissions(self):
        if self.request.method not in SAFE_METHODS:
            return [IsSuperAdmin()]
        return super().get_permissions()


@extend_schema(tags=['Permisos'])
class PermissionViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Lista permisos disponibles para asignarlos a usuarios o grupos.
    Solo accesible para administradores.
    """
    queryset = Permission.objects.all().order_by("content_type__app_label", "codename")
    serializer_class = PermissionSerializer
    permission_classes = [IsAdminUser]


@extend_schema(tags=['Empresas'])
@relation_conflict_schema(TenantSerializer)
class TenantViewSet(AuditedModelViewSet):
    serializer_class = TenantSerializer
    permission_classes = [IsSuperAdmin]

    def get_queryset(self):
        return Tenant.objects.all().order_by("name")

    def perform_create(self, serializer):
        tenant = serializer.save(created_by_user_id=str(self.request.user.id))
        _record_admin_audit(
            self.request,
            action="tenant_created",
            resource_type="tenant",
            resource_id=tenant.tenant_id,
            tenant_id=tenant.tenant_id,
            target_user_id=None,
            metadata={"name": tenant.name},
        )

    def perform_update(self, serializer):
        previous_status = serializer.instance.status
        tenant = serializer.save()
        _record_admin_audit(
            self.request,
            action="tenant_status_changed" if tenant.status != previous_status else "tenant_updated",
            resource_type="tenant",
            resource_id=tenant.tenant_id,
            tenant_id=tenant.tenant_id,
            target_user_id=None,
            metadata={"name": tenant.name, "status": tenant.status, "previous_status": previous_status},
        )

    def perform_destroy(self, instance):
        from .models import AuditLog

        if Tenant.objects.count() <= 1:
            raise serializers.ValidationError("No se puede eliminar la única organización registrada.")
        if TenantMembership.objects.filter(tenant=instance, user_id=str(self.request.user.pk), status="ACTIVE").exists():
            raise serializers.ValidationError("No puedes eliminar la organización donde tienes sesión activa.")
        if self.request.query_params.get("safe") == "1" and (
            TenantMembership.objects.filter(tenant=instance).exists()
            or AuditLog.objects.filter(tenant_id=instance.tenant_id).exists()
        ):
            raise serializers.ValidationError(
                "Solo se pueden eliminar organizaciones de prueba sin usuarios ni auditoría. Usa Inhabilitar para suspenderla."
            )
        super().perform_destroy(instance)


@extend_schema(tags=['Areas'])
@relation_conflict_schema(TenantAreaSerializer)
class TenantAreaViewSet(AuditedModelViewSet):
    serializer_class = TenantAreaSerializer
    permission_classes = [IsTenantAdminOrSuperAdmin]

    def get_queryset(self):
        queryset = TenantArea.objects.select_related("tenant", "parent_area").order_by("tenant__name", "name")
        if self.request.user.is_superuser:
            return queryset
        return queryset.filter(
            Q(parent_area__isnull=True) | Q(parent_area__tenant_id=F("tenant_id")),
            tenant_id__in=tenant_admin_ids(self.request.user),
        )

    def perform_create(self, serializer):
        tenant_id = serializer.validated_data["tenant"].tenant_id
        if not self.request.user.is_superuser and tenant_id not in tenant_admin_ids(self.request.user):
            raise serializers.ValidationError("No tienes permisos para crear áreas en esta organización.")
        area = serializer.save()
        _record_admin_audit(
            self.request,
            action="tenant_area_created",
            resource_type="tenant_area",
            resource_id=area.area_id,
            tenant_id=area.tenant_id,
            target_user_id=None,
            metadata={"name": area.name},
        )

    def perform_update(self, serializer):
        prev_active = serializer.instance.is_active
        area = serializer.save()
        _record_admin_audit(
            self.request,
            action="tenant_area_status_changed" if area.is_active != prev_active else "tenant_area_updated",
            resource_type="tenant_area",
            resource_id=area.area_id,
            tenant_id=area.tenant_id,
            target_user_id=None,
            metadata={"name": area.name, "is_active": area.is_active},
        )

    def perform_destroy(self, instance):
        if (
            not self.request.user.is_superuser
            and TenantArea.objects.filter(parent_area=instance).exclude(tenant_id=instance.tenant_id).exists()
        ):
            raise PermissionDenied("No se puede eliminar un área referenciada por otra organización.")
        if TenantArea.objects.filter(parent_area=instance, tenant_id=instance.tenant_id).exists():
            raise serializers.ValidationError(
                "No se puede eliminar un área que tiene subáreas dependientes. Reubícalas primero o inhabilita el área."
            )
        if TenantMembership.objects.filter(area=instance).exists():
            raise serializers.ValidationError(
                "No se puede eliminar un área con usuarios asignados. Reasigna los usuarios o inhabilita el área."
            )
        tenant_id = instance.tenant_id
        area_id = instance.area_id
        name = instance.name
        super().perform_destroy(instance)
        _record_admin_audit(
            self.request,
            action="tenant_area_deleted",
            resource_type="tenant_area",
            resource_id=area_id,
            tenant_id=tenant_id,
            target_user_id=None,
            metadata={"name": name},
        )


def _record_admin_audit(
    request,
    *,
    action: str,
    resource_type: str,
    resource_id: str | None,
    tenant_id: str | None,
    target_user_id: str | int | None,
    metadata: dict | None = None,
) -> None:
    from .audit_logs import record_audit_log

    try:
        with transaction.atomic():
            record_audit_log(
                action=action,
                resource_type=resource_type,
                resource_id=resource_id,
                actor_user_id=request.user.pk,
                tenant_id=tenant_id,
                target_user_id=target_user_id,
                ip_address=request.META.get("REMOTE_ADDR"),
                user_agent=request.META.get("HTTP_USER_AGENT"),
                metadata=metadata or {},
            )
    except DatabaseError:
        pass


@extend_schema(tags=['Membresias'])
@relation_conflict_schema(TenantMembershipSerializer)
class TenantMembershipViewSet(AuditedModelViewSet):
    serializer_class = TenantMembershipSerializer
    permission_classes = [IsTenantAdminOrSuperAdmin]

    def get_permissions(self):
        if self.action == "create":
            return [IsSuperAdmin()]
        return super().get_permissions()

    @extend_schema(request=TenantUserProvisionSerializer, responses={201: TenantMembershipSerializer, 409: OpenApiResponse(description="La relación cambió; recargar antes de reintentar.")})
    @action(detail=False, methods=["post"], url_path="provision", serializer_class=TenantUserProvisionSerializer)
    def provision(self, request):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        tenant_id = serializer.validated_data["tenant"].pk
        if not request.user.is_superuser and tenant_id not in tenant_admin_ids(request.user):
            raise PermissionDenied("No tienes permisos para crear usuarios en esta empresa.")
        membership = serializer.save()
        _record_admin_audit(
            request,
            action="tenant_user_provisioned",
            resource_type="user",
            resource_id=str(membership.user_id),
            tenant_id=membership.tenant_id,
            target_user_id=membership.user_id,
            metadata={"role": membership.role, "area_id": membership.area_id},
        )
        return Response(TenantMembershipSerializer(membership).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        request=TenantUserManageSerializer,
        responses={
            200: inline_serializer(
                name="TenantUserManageResponse",
                fields={
                    "user": UserSerializer(),
                    "membership": TenantMembershipSerializer(),
                    "group_ids": serializers.ListField(child=serializers.CharField()),
                },
            ),
            400: OpenApiResponse(description="Datos inválidos o regla de seguridad administrativa"),
            403: OpenApiResponse(description="Sin permisos para gestionar esta cuenta"),
            404: OpenApiResponse(description="Membresía no encontrada"),
        },
    )
    @method_decorator(never_cache)
    @action(detail=True, methods=["patch"], url_path="manage", serializer_class=TenantUserManageSerializer)
    @transaction.atomic
    def manage(self, request, pk=None):
        membership = (
            self.get_queryset()
            .select_for_update(of=("self",))
            .filter(pk=pk)
            .first()
        )
        if membership is None:
            return Response({"detail": "Membresía no encontrada."}, status=status.HTTP_404_NOT_FOUND)

        if not str(membership.user_id).isdigit():
            return Response({"detail": "Cuenta de usuario no válida."}, status=status.HTTP_404_NOT_FOUND)

        target_user = User.objects.select_for_update().filter(pk=int(membership.user_id)).first()
        if target_user is None:
            return Response({"detail": "Usuario no encontrado."}, status=status.HTTP_404_NOT_FOUND)

        actor_is_super = bool(request.user.is_superuser)
        actor_is_tenant_admin = actor_is_super or membership.tenant_id in tenant_admin_ids(request.user)
        if not actor_is_tenant_admin:
            raise PermissionDenied("No tienes permisos para gestionar usuarios en esta organización.")
        if target_user.is_superuser and not actor_is_super:
            raise PermissionDenied("No tienes permisos para modificar una cuenta superadministradora.")

        serializer = TenantUserManageSerializer(
            data=request.data,
            context={"membership": membership, "target_user": target_user, "request": request},
        )
        serializer.is_valid(raise_exception=True)
        validated = serializer.validated_data

        is_self = str(request.user.pk) == str(target_user.pk)
        new_role = validated.get("role", membership.role)
        new_active = validated.get("is_active")

        if not actor_is_tenant_admin and (new_role == "TENANT_ADMIN" or membership.role == "TENANT_ADMIN"):
            raise PermissionDenied("Solo un administrador de organización puede gestionar roles administrativos.")

        if is_self and new_active is False:
            raise serializers.ValidationError({"is_active": "No puedes desactivar tu propia cuenta."})

        if (
            membership.role == "TENANT_ADMIN"
            and membership.status == "ACTIVE"
            and (new_role != "TENANT_ADMIN" or new_active is False)
        ):
            other_admin_user_ids = list(
                TenantMembership.objects.filter(
                    tenant_id=membership.tenant_id,
                    role="TENANT_ADMIN",
                    status="ACTIVE",
                )
                .exclude(pk=membership.pk)
                .values_list("user_id", flat=True)
            )
            active_other_admins = User.objects.filter(
                pk__in=[int(uid) for uid in other_admin_user_ids if str(uid).isdigit()],
                is_active=True,
            ).exists()
            if not active_other_admins:
                field = "role" if new_role != "TENANT_ADMIN" else "is_active"
                raise serializers.ValidationError(
                    {field: "Debe permanecer al menos un administrador activo en la organización."}
                )

        profile_changed_fields = []
        for field in ("first_name", "last_name", "email"):
            if field in validated and getattr(target_user, field) != validated[field]:
                setattr(target_user, field, validated[field])
                profile_changed_fields.append(field)

        membership_changed = False
        previous_role = membership.role
        previous_area_id = membership.area_id
        previous_status = membership.status
        previous_user_active = target_user.is_active

        if "role" in validated and membership.role != validated["role"]:
            membership.role = validated["role"]
            membership_changed = True
        if "area" in validated:
            next_area = validated["area"]
            next_area_id = next_area.pk if next_area is not None else None
            if membership.area_id != next_area_id:
                membership.area = next_area
                membership_changed = True

        status_changed = False
        if new_active is False:
            if membership.status != "INACTIVE":
                membership.status = "INACTIVE"
                membership_changed = True
                status_changed = True
            has_other_active_memberships = (
                TenantMembership.objects.filter(
                    user_id=str(target_user.pk),
                    status="ACTIVE",
                    tenant__status="ACTIVE",
                )
                .exclude(pk=membership.pk)
                .exists()
            )
            if not has_other_active_memberships and not target_user.is_superuser and target_user.is_active:
                target_user.is_active = False
                profile_changed_fields.append("is_active")
                status_changed = True
        elif new_active is True:
            if membership.status != "ACTIVE":
                membership.status = "ACTIVE"
                membership_changed = True
                status_changed = True
            if not target_user.is_active:
                target_user.is_active = True
                profile_changed_fields.append("is_active")
                status_changed = True

        if profile_changed_fields:
            target_user.save(update_fields=list(dict.fromkeys(profile_changed_fields)))
        if membership_changed:
            membership.updated_at = timezone.now()
            membership.save(update_fields=["role", "area", "status", "updated_at"])

        groups_changed = False
        current_group_ids = list(
            TenantUserGroup.objects.filter(
                tenant_id=membership.tenant_id, user_id=str(target_user.pk)
            ).values_list("group_id", flat=True)
        )
        if "group_ids" in validated:
            desired_groups = validated.get("_resolved_groups", [])
            desired_ids = [g.group_id for g in desired_groups]
            if set(desired_ids) != set(current_group_ids):
                TenantUserGroup.objects.filter(
                    tenant_id=membership.tenant_id, user_id=str(target_user.pk)
                ).exclude(group_id__in=desired_ids).delete()
                existing_set = set(current_group_ids)
                for group in desired_groups:
                    if group.group_id not in existing_set:
                        TenantUserGroup.objects.create(
                            tenant_id=membership.tenant_id,
                            user_id=str(target_user.pk),
                            group=group,
                        )
                groups_changed = True
                current_group_ids = desired_ids

        non_status_profile_fields = [f for f in profile_changed_fields if f != "is_active"]
        if non_status_profile_fields or previous_role != membership.role or previous_area_id != membership.area_id:
            _record_admin_audit(
                request,
                action="tenant_user_updated",
                resource_type="user",
                resource_id=str(target_user.pk),
                tenant_id=membership.tenant_id,
                target_user_id=target_user.pk,
                metadata={
                    "changed_fields": non_status_profile_fields,
                    "role": membership.role,
                    "previous_role": previous_role,
                    "area_id": membership.area_id,
                },
            )
        if status_changed:
            _record_admin_audit(
                request,
                action="tenant_user_status_changed",
                resource_type="user",
                resource_id=str(target_user.pk),
                tenant_id=membership.tenant_id,
                target_user_id=target_user.pk,
                metadata={
                    "previous_status": previous_status,
                    "status": membership.status,
                    "previous_is_active": previous_user_active,
                    "is_active": target_user.is_active,
                },
            )
        if groups_changed:
            _record_admin_audit(
                request,
                action="tenant_user_groups_updated",
                resource_type="user",
                resource_id=str(target_user.pk),
                tenant_id=membership.tenant_id,
                target_user_id=target_user.pk,
                metadata={"group_ids": current_group_ids},
            )

        return Response(
            {
                "user": UserSerializer(target_user).data,
                "membership": TenantMembershipSerializer(membership).data,
                "group_ids": current_group_ids,
            },
            status=status.HTTP_200_OK,
        )

    @extend_schema(
        request=TenantUserResetPasswordSerializer,
        responses={
            200: inline_serializer(
                name="TenantUserResetPasswordResponse",
                fields={"status": serializers.CharField(), "detail": serializers.CharField()},
            ),
            400: OpenApiResponse(description="Contraseña no cumple política de seguridad"),
            403: OpenApiResponse(description="Sin permisos para restablecer contraseña"),
            404: OpenApiResponse(description="Membresía no encontrada"),
        },
    )
    @method_decorator(never_cache)
    @action(
        detail=True,
        methods=["post"],
        url_path="reset-password",
        serializer_class=TenantUserResetPasswordSerializer,
    )
    @transaction.atomic
    def reset_password(self, request, pk=None):
        membership = (
            self.get_queryset()
            .select_for_update(of=("self",))
            .filter(pk=pk)
            .first()
        )
        if membership is None or not str(membership.user_id).isdigit():
            return Response({"detail": "Membresía no encontrada."}, status=status.HTTP_404_NOT_FOUND)

        target_user = User.objects.select_for_update().filter(pk=int(membership.user_id)).first()
        if target_user is None:
            return Response({"detail": "Usuario no encontrado."}, status=status.HTTP_404_NOT_FOUND)

        actor_is_super = bool(request.user.is_superuser)
        if not actor_is_super and membership.tenant_id not in tenant_admin_ids(request.user):
            raise PermissionDenied("No tienes permisos para restablecer contraseñas en esta organización.")
        if target_user.is_superuser and not actor_is_super:
            raise PermissionDenied("No tienes permisos para restablecer la contraseña de un superadministrador.")

        serializer = TenantUserResetPasswordSerializer(
            data=request.data,
            context={"target_user": target_user, "request": request},
        )
        serializer.is_valid(raise_exception=True)
        target_user.set_password(serializer.validated_data["new_password"])
        target_user.save(update_fields=["password"])

        audit_auth_event("tenant_user_password_reset", actor_id=request.user.pk, target_user_id=target_user.pk)
        _record_admin_audit(
            request,
            action="tenant_user_password_reset",
            resource_type="user",
            resource_id=str(target_user.pk),
            tenant_id=membership.tenant_id,
            target_user_id=target_user.pk,
            metadata={"assisted_by_admin": True},
        )
        return Response(
            {
                "status": "password_updated",
                "detail": "Contraseña restablecida correctamente. Las sesiones previas del usuario fueron revocadas.",
            },
            status=status.HTTP_200_OK,
        )

    def get_queryset(self):
        queryset = TenantMembership.objects.select_related("tenant", "area").order_by("tenant__name", "role", "user_id")
        if self.request.user.is_superuser:
            return queryset
        return queryset.filter(
            Q(area__isnull=True) | Q(area__tenant_id=F("tenant_id")),
            tenant_id__in=tenant_admin_ids(self.request.user),
        )

    def perform_create(self, serializer):
        serializer.save(created_by_user_id=str(self.request.user.id))

    def perform_update(self, serializer):
        membership = serializer.instance
        if serializer.validated_data.get("user_id", membership.user_id) != membership.user_id:
            raise serializers.ValidationError("El usuario de la membresía es inmutable.")
        serializer.save()

    @transaction.atomic
    def perform_destroy(self, instance):
        membership = TenantMembership.objects.select_for_update().filter(pk=instance.pk).first()
        if membership is None:
            return
        TenantUserGroup.objects.filter(tenant_id=membership.tenant_id, user_id=membership.user_id).delete()
        super().perform_destroy(membership)

    @action(detail=True, methods=["delete"], url_path="safe-delete")
    @method_decorator(never_cache)
    @transaction.atomic
    def safe_delete(self, request, pk=None):
        from .models import AuditLog

        membership = self.get_object()
        try:
            target_user = User.objects.select_for_update().get(pk=int(membership.user_id))
        except (ValueError, User.DoesNotExist):
            raise serializers.ValidationError("Cuenta de usuario no encontrada.")

        if str(target_user.pk) == str(request.user.pk):
            raise serializers.ValidationError("No puedes eliminar tu propia cuenta.")
        if target_user.is_superuser and not request.user.is_superuser:
            raise PermissionDenied("Solo un superadministrador puede gestionar cuentas globales.")
        if membership.role == "TENANT_ADMIN":
            other_admins = TenantMembership.objects.filter(
                tenant_id=membership.tenant_id, role="TENANT_ADMIN", status="ACTIVE"
            ).exclude(pk=membership.pk).exists()
            if not other_admins:
                raise serializers.ValidationError("No se puede eliminar al último administrador activo de la organización.")
        if target_user.last_login is not None or AuditLog.objects.filter(actor_user_id=str(target_user.pk)).exists():
            raise serializers.ValidationError(
                "Esta cuenta tiene actividad o historial registrado y no puede eliminarse. Usa «Inhabilitar cuenta» para revocar su acceso."
            )

        tenant_id = membership.tenant_id
        username = target_user.username
        target_pk = target_user.pk
        TenantUserGroup.objects.filter(tenant_id=tenant_id, user_id=str(target_pk)).delete()
        membership.delete()
        has_other_memberships = TenantMembership.objects.filter(user_id=str(target_pk)).exists()
        if not has_other_memberships and not target_user.is_superuser:
            target_user.delete()

        _record_admin_audit(
            request,
            action="tenant_user_deleted",
            resource_type="user",
            resource_id=str(target_pk),
            tenant_id=tenant_id,
            target_user_id=target_pk,
            metadata={"username": username, "deleted_user_account": not has_other_memberships},
        )
        return Response({"deleted": True}, status=status.HTTP_200_OK)


@extend_schema(tags=['Grupos Tenant'])
@relation_conflict_schema(TenantGroupSerializer)
class TenantGroupViewSet(AuditedModelViewSet):
    serializer_class = TenantGroupSerializer
    permission_classes = [IsTenantAdminOrSuperAdmin]

    def get_queryset(self):
        queryset = TenantGroup.objects.select_related("tenant").order_by("tenant__name", "name")
        if self.request.user.is_superuser:
            return queryset
        return queryset.filter(tenant_id__in=tenant_admin_ids(self.request.user))

    def perform_create(self, serializer):
        tenant_id = serializer.validated_data["tenant"].tenant_id
        if not self.request.user.is_superuser and tenant_id not in tenant_admin_ids(self.request.user):
            raise serializers.ValidationError("No tienes permisos para crear grupos en esta organización.")
        group = serializer.save()
        _record_admin_audit(
            self.request,
            action="tenant_group_created",
            resource_type="tenant_group",
            resource_id=group.group_id,
            tenant_id=group.tenant_id,
            target_user_id=None,
            metadata={"name": group.name},
        )

    def perform_update(self, serializer):
        prev_active = serializer.instance.is_active
        group = serializer.save()
        _record_admin_audit(
            self.request,
            action="tenant_group_status_changed" if group.is_active != prev_active else "tenant_group_updated",
            resource_type="tenant_group",
            resource_id=group.group_id,
            tenant_id=group.tenant_id,
            target_user_id=None,
            metadata={"name": group.name, "is_active": group.is_active},
        )

    @transaction.atomic
    def perform_destroy(self, instance):
        instance = TenantGroup.objects.select_for_update().filter(pk=instance.pk).first()
        if instance is None:
            return
        if not self.request.user.is_superuser and TenantUserGroup.objects.filter(
            group=instance
        ).exclude(tenant=instance.tenant_id).exists():
            raise PermissionDenied("El grupo tiene asignaciones de otra empresa que requieren revisión global.")
        tenant_id = instance.tenant_id
        group_id = instance.group_id
        name = instance.name
        affected = TenantUserGroup.objects.filter(group=instance, tenant_id=tenant_id).count()
        super().perform_destroy(instance)
        _record_admin_audit(
            self.request,
            action="tenant_group_deleted",
            resource_type="tenant_group",
            resource_id=group_id,
            tenant_id=tenant_id,
            target_user_id=None,
            metadata={"name": name, "affected_members": affected},
        )


@extend_schema(tags=['Usuarios en grupos tenant'])
@relation_conflict_schema(TenantUserGroupSerializer)
class TenantUserGroupViewSet(AuditedModelViewSet):
    serializer_class = TenantUserGroupSerializer
    permission_classes = [IsTenantAdminOrSuperAdmin]

    def get_queryset(self):
        queryset = TenantUserGroup.objects.select_related("tenant", "group").order_by("tenant_id", "user_id")
        if self.request.user.is_superuser:
            return queryset
        return queryset.filter(
            tenant_id__in=tenant_admin_ids(self.request.user), group__tenant_id=F("tenant_id")
        )

    def perform_create(self, serializer):
        tenant_id = serializer.validated_data["tenant"].tenant_id
        if not self.request.user.is_superuser and tenant_id not in tenant_admin_ids(self.request.user):
            raise serializers.ValidationError("No tienes permisos para asignar grupos en esta empresa.")
        serializer.save()


# --- SECCIÓN: AUTENTICACIÓN ---

@method_decorator(never_cache, name="dispatch")
class LoginView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    @extend_schema(
        summary="Inicio de Sesión (JWT)",
        description="Autentica credenciales y entrega tokens con roles y permisos incluidos en el payload.",
        request=inline_serializer(
            name='LoginRequest',
            fields={
                'username': serializers.CharField(),
                'password': serializers.CharField(),
            }
        ),
        responses={
            200: inline_serializer(
                name='LoginResponse',
                fields={
                    'access': serializers.CharField(),
                    'refresh': serializers.CharField(),
                    'user': UserProfileSerializer(),
                }
            ),
            400: OpenApiResponse(description="Credenciales incorrectas"),
            429: OpenApiResponse(description="Límite de intentos alcanzado"),
        },
        tags=['Autenticación']
    )
    def post(self, request):
        data = request.data if isinstance(request.data, Mapping) else {}
        username = data.get('username')
        password = data.get('password')
        retry_after = login_retry_after(request, username)
        if retry_after:
            audit_auth_event("login_throttled", channel="api")
            raise Throttled(wait=retry_after)
        if not isinstance(username, str) or not isinstance(password, str):
            audit_auth_event("login_failed", channel="api")
            return Response({'error': 'Credenciales inválidas'}, status=status.HTTP_400_BAD_REQUEST)
        user = authenticate(username=username, password=password)

        if user:
            update_last_login(None, user)
            refresh = MyTokenObtainPairSerializer.get_token(user)
            response = Response({
                'access': str(refresh.access_token),
                'refresh': str(refresh),
                'user': serialize_user_profile(user),
            }, status=status.HTTP_200_OK)

            csrf_token = get_token(request)
            response.set_cookie('csrftoken', csrf_token)
            audit_auth_event("login_succeeded", channel="api", actor_id=user.pk)
            return response

        audit_auth_event("login_failed", channel="api")
        return Response({'error': 'Credenciales inválidas'}, status=status.HTTP_400_BAD_REQUEST)


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(
        summary="Cerrar Sesión",
        description="Invalida el Refresh Token actual enviándolo a la lista negra.",
        request=inline_serializer(
            name='LogoutRequest',
            fields={'refresh': serializers.CharField()}
        ),
        responses={
            205: OpenApiResponse(description="Sesión cerrada correctamente"),
            400: OpenApiResponse(description="Refresh no válido"),
            401: OpenApiResponse(description="Sesión no válida"),
        },
        tags=['Autenticación']
    )
    def post(self, request):
        refresh_token = request.data.get("refresh") if isinstance(request.data, Mapping) else None
        if not isinstance(refresh_token, str) or not refresh_token:
            return Response({'error': 'Token inválido'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            token = RefreshToken(refresh_token)
            if str(token.get(api_settings.USER_ID_CLAIM)) != str(request.user.pk):
                return Response({'error': 'Token inválido'}, status=status.HTTP_400_BAD_REQUEST)
            token.blacklist()
            return Response({'mensaje': 'Logout exitoso'}, status=status.HTTP_205_RESET_CONTENT)
        except TokenError:
            return Response({'error': 'Token inválido'}, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(never_cache, name="dispatch")
class MeView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(
        summary="Perfil del usuario autenticado",
        description="Entrega identidad, grupos, roles y permisos del usuario actual.",
        responses={200: UserProfileSerializer, 401: OpenApiResponse(description="Sesión no válida")},
        tags=['Autenticación']
    )
    def get(self, request):
        return Response(serialize_user_profile(request.user), status=status.HTTP_200_OK)


@extend_schema(
    summary="Refrescar Token de Acceso",
    description="Toma un Refresh Token válido y entrega un nuevo Access Token.",
    responses={
        200: inline_serializer(name="AccessRefreshResponse", fields={"access": serializers.CharField()}),
        400: OpenApiResponse(description="Falta refresh"),
        401: OpenApiResponse(description="Sesión no válida"),
    },
    tags=['Autenticación']
)
@method_decorator(never_cache, name="dispatch")
class DecoratedTokenRefreshView(TokenRefreshView):
    serializer_class = CurrentClaimsRefreshSerializer


class ChangePasswordView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(
        summary="Cambiar contraseña",
        description="Permite al usuario autenticado cambiar su contraseña validando la anterior.",
        request=ChangePasswordSerializer,
        responses={
            200: OpenApiResponse(description="Contraseña cambiada exitosamente"),
            400: OpenApiResponse(description="Datos incorrectos")
        },
        tags=['Autenticación']
    )
    @transaction.atomic
    def post(self, request):
        user = User.objects.select_for_update().filter(pk=request.user.pk, is_active=True).first()
        if user is None:
            raise PermissionDenied("La cuenta ya no está activa.")
        serializer = ChangePasswordSerializer(data=request.data, context={"user": user})
        if not serializer.is_valid():
            message = next(iter(serializer.errors.values()))[0]
            return Response({"error": message}, status=status.HTTP_400_BAD_REQUEST)
        user.set_password(serializer.validated_data["new_password"])
        user.save(update_fields=["password"])
        audit_auth_event("password_changed", actor_id=user.pk)
        return Response({"mensaje": "Contraseña actualizada correctamente."}, status=status.HTTP_200_OK)
