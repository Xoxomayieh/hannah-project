from django.contrib import admin

from .models import Trip


@admin.register(Trip)
class TripAdmin(admin.ModelAdmin):
    list_display = ("__str__", "cycle_used_hrs", "start_time")
    readonly_fields = ("public_id", "start_time")
