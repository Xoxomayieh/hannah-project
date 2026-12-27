from django.urls import path

from .views import LocationSuggestView, PlanTripView, TripDetailView

urlpatterns = [
    path('plan/', PlanTripView.as_view(), name='plan-trip'),
    path('suggest/', LocationSuggestView.as_view(), name='suggest-location'),
    path('<str:public_id>/', TripDetailView.as_view(), name='trip-detail'),
]
